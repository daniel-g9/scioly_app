/* Accounts + cloud sync through Supabase.
 *
 * Local storage stays the source of truth while you use the site; this module
 *  - on sign-in: pulls your cloud copy, merges it with what's in this browser (guest progress included), pushes the result
 *  - after every save: pushes changed events a moment later (read, merge, write, so two devices don't clobber each other)
 *  - when the tab regains focus: pulls again so work done on another device shows up
 * If config.js is empty or the Supabase library can't load, the site keeps working without accounts.
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { Store, mergeBucket, mergeProfile } from "./store.js";

const LIB = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
const PUSH_DELAY = 1500, PULL_THROTTLE = 15000;

let sb = null, pushTimer = null, lastPull = 0, busy = Promise.resolve();
const pushed = {};            // event id (or "__profile") -> JSON last written to the cloud
const listeners = new Set();

export const Sync = {
  enabled: !!(SUPABASE_URL && SUPABASE_ANON_KEY),
  ready: false,
  user: null,                 // { id, email, name }
  status: "off",              // off | syncing | ok | offline | error
  error: null,
  lastSync: null,
  onChange(fn) { listeners.add(fn); },
};
const emit = (dataChanged = false) => listeners.forEach(fn => fn(dataChanged));
const setStatus = (s, err = null) => { Sync.status = s; Sync.error = err; if (s === "ok") Sync.lastSync = Date.now(); emit(); };
const serial = fn => (busy = busy.then(fn, fn));   // one network operation at a time

function setUser(u) {
  const same = Sync.user && u && Sync.user.id === u.id;
  Sync.user = u ? { id: u.id, email: u.email, name: u.user_metadata?.name || u.email.split("@")[0], admin: same ? Sync.user.admin : false } : null;
  if (u && !same) sb.rpc("is_admin").then(({ data }) => { if (Sync.user?.id === u.id && data) { Sync.user.admin = true; emit(); } });
}
export const client = () => sb;

export async function initSync() {
  if (!Sync.enabled) { Sync.ready = true; return; }
  try {
    const { createClient } = await import(LIB);
    sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  } catch (e) {
    console.warn("Supabase failed to load; running without accounts", e);
    Sync.enabled = false; Sync.ready = true; return;
  }
  const { data } = await sb.auth.getSession();
  setUser(data.session?.user);
  Sync.ready = true;
  sb.auth.onAuthStateChange((evt, session) => {
    if (evt === "SIGNED_OUT") { setUser(null); setStatus("off"); }
    else if (session?.user) setUser(session.user);
  });
  Store.onSave(() => { if (Sync.user) schedulePush(); });
  const refresh = () => { if (Sync.user && document.visibilityState === "visible" && Date.now() - lastPull > PULL_THROTTLE) pull(); };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);
  window.addEventListener("online", () => Sync.user && pull());
  if (Sync.user) await pull();
}

/* ---------- auth ---------- */
const friendly = e => {
  const m = e?.message || String(e);
  if (/invalid login/i.test(m)) return "Wrong email or password.";
  if (/already registered/i.test(m)) return "That email already has an account. Sign in instead.";
  if (/password should be/i.test(m)) return "Password must be at least 6 characters.";
  if (/fetch|network/i.test(m)) return "Can't reach the server. Check your connection.";
  return m;
};

export async function signUp(email, password, name) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name } } });
  if (error) throw new Error(friendly(error));
  if (!data.session) throw new Error("Account created, but Supabase is asking for email confirmation. Turn off \"Confirm email\" in Supabase (Authentication → Sign In / Providers → Email), then sign in.");
  setUser(data.session.user);
  await pull();
}

export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(friendly(error));
  setUser(data.user);
  await pull();
}

export async function signOut() {
  await flush();
  await sb.auth.signOut();
  // progress lives in the cloud now; clear it from this browser (keep the theme)
  const settings = Store.d.settings;
  Store.d = { settings }; Store.load(); Store.save();
  location.reload();
}

/* ---------- sync ---------- */
function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => serial(push), PUSH_DELAY);
}
export function flush() { clearTimeout(pushTimer); return serial(push); }
export function syncNow() { return pull(); }

/* Pull everything, merge into local, then push whatever the cloud is missing. */
export function pull() {
  return serial(async () => {
    if (!Sync.user) return;
    lastPull = Date.now();
    setStatus("syncing");
    try {
      const [p, g] = await Promise.all([
        sb.from("profiles").select("data").eq("user_id", Sync.user.id).maybeSingle(),
        sb.from("progress").select("event,data").eq("user_id", Sync.user.id),
      ]);
      if (p.error) throw p.error; if (g.error) throw g.error;
      const beforeLocal = JSON.stringify(Store.d.ev) + JSON.stringify(Store.d.profile.events);
      if (p.data) { mergeProfile(Store.d.profile, p.data.data); pushed.__profile = JSON.stringify(p.data.data); }
      for (const row of g.data) {
        mergeBucket(Store.ev(row.event), row.data);
        pushed[row.event] = JSON.stringify(row.data);
      }
      const changed = JSON.stringify(Store.d.ev) + JSON.stringify(Store.d.profile.events) !== beforeLocal;
      if (changed) Store.save();       // also schedules a push, which writes back anything the cloud lacked
      await push(true);
      setStatus("ok");
      emit(changed);
    } catch (e) { handleErr(e); }
  });
}

/* Write changed buckets. Each is re-read and merged first so a concurrent device's changes survive. */
async function push(skipStatus) {
  if (!Sync.user) return;
  const uid = Sync.user.id;
  const profileData = { events: Store.d.profile.events, t: Store.d.profile.t || 0 };
  const jobs = [];
  if (JSON.stringify(profileData) !== pushed.__profile) jobs.push(["__profile", profileData]);
  for (const [id, bucket] of Object.entries(Store.d.ev)) {
    if (JSON.stringify(bucket) !== pushed[id]) jobs.push([id, bucket]);
  }
  if (!jobs.length) return;
  if (!skipStatus) setStatus("syncing");
  try {
    let localChanged = false;
    for (const [id, data] of jobs) {
      if (id === "__profile") {
        const { error } = await sb.from("profiles").upsert({ user_id: uid, name: Sync.user.name, data, updated_at: new Date().toISOString() });
        if (error) throw error;
        pushed.__profile = JSON.stringify(data);
        continue;
      }
      const cur = await sb.from("progress").select("data").eq("user_id", uid).eq("event", id).maybeSingle();
      if (cur.error) throw cur.error;
      if (cur.data) {
        const before = JSON.stringify(data);
        mergeBucket(data, cur.data.data);
        if (JSON.stringify(data) !== before) localChanged = true;
      }
      const { error } = await sb.from("progress").upsert({ user_id: uid, event: id, data, updated_at: new Date().toISOString() });
      if (error) throw error;
      pushed[id] = JSON.stringify(data);
    }
    if (localChanged) { Store.save(); emit(true); }
    if (!skipStatus) setStatus("ok");
  } catch (e) { handleErr(e); }
}

function handleErr(e) {
  console.warn("sync failed", e);
  if (!navigator.onLine || /fetch|network/i.test(e?.message || "")) setStatus("offline");
  else setStatus("error", e?.message || String(e));
}
