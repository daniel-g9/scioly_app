/* Local progress store.
 *
 * Shape (localStorage "scioly-c-v1"):
 *   { v: 1,
 *     settings: { theme },
 *     profile:  { events: [eventId...], current: eventId, t },
 *     ev: { [eventId]: { attempts: {testId|__mix|__review: [...]}, progress: {testId: session | {gone: ts}},
 *                        qstats: {"tid|qid": {n,sum,last,t}}, flags: {"tid|qid": ts},
 *                        resetAt?: ts } } }
 *
 * Everything carries a timestamp so two devices' copies can be merged (see mergeBucket):
 *   flags: positive ts = starred, negative ts = un-starred at |ts|
 *   progress: {gone: ts} = test finished or discarded at ts
 *   resetAt: anything older than this was wiped by "reset progress"
 *
 * Every write goes through save(), which also tells listeners (sync.js pushes to the cloud from there).
 */
const SKEY = "scioly-c-v1";
const listeners = new Set();

export const Store = {
  d: null,
  load() {
    try { this.d = JSON.parse(localStorage.getItem(SKEY)) || {}; } catch (e) { this.d = {}; }
    this.d.v = 1;
    this.d.settings ||= {};
    this.d.profile ||= { events: [], current: null };
    this.d.ev ||= {};
  },
  save() {
    try { localStorage.setItem(SKEY, JSON.stringify(this.d)); } catch (e) { console.warn("save failed", e); }
    listeners.forEach(fn => fn(this.d));
  },
  onSave(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  /* per-event bucket, created on demand */
  ev(id) {
    const e = this.d.ev[id] ||= {};
    e.attempts ||= {}; e.progress ||= {}; e.qstats ||= {}; e.flags ||= {};
    return e;
  },

  setEvents(ids) {
    const p = this.d.profile;
    p.events = ids;
    if (!ids.includes(p.current)) p.current = ids[0] || null;
    p.t = Date.now();
    this.save();
  },
  // which event is open is per-device, so it doesn't bump profile.t
  setCurrent(id) { this.d.profile.current = id; this.save(); },

  /* Accepts a backup from this site, or one exported from the old Dynamic Planet app. */
  importBackup(obj) {
    if (obj && obj.ev && obj.profile) {
      for (const [id, bucket] of Object.entries(obj.ev)) mergeBucket(this.ev(id), bucket);
      if (!this.d.profile.events.length) this.d.profile = obj.profile;
      else this.d.profile.events = [...new Set([...this.d.profile.events, ...obj.profile.events])];
      this.save(); return "site";
    }
    if (obj && obj.attempts && obj.qstats) {  // old dynamic_planet_2027 backup
      mergeBucket(this.ev("dynamic-planet"), obj);
      const p = this.d.profile;
      if (!p.events.includes("dynamic-planet")) p.events.push("dynamic-planet");
      p.current ||= "dynamic-planet";
      this.save(); return "dynamic-planet";
    }
    throw new Error("not a backup");
  },

  resetEvent(id) { this.d.ev[id] = { resetAt: Date.now() }; this.save(); },
  resetAll() {
    const now = Date.now();
    for (const id of Object.keys(this.d.ev)) this.d.ev[id] = { resetAt: now };
    this.d.profile = { events: [], current: null, t: now };
    this.save();
  },
};

/* helpers for the timestamped fields */
export const isStarred = (bucket, k) => (bucket.flags[k] || 0) > 0;
export const liveProgress = (bucket, tid) => { const p = bucket.progress[tid]; return p && !p.gone ? p : null; };
const progStamp = p => p.gone || p.saved || p.start || 0;
const qstatStamp = st => st.t || 0;

/* Merge another copy of an event bucket into `into` (in place, so references to it stay valid).
 * Attempts are unioned by id; for everything else the newest timestamp wins. */
export function mergeBucket(into, from) {
  into.attempts ||= {}; into.progress ||= {}; into.qstats ||= {}; into.flags ||= {};
  for (const [k, list] of Object.entries(from.attempts || {})) {
    const cur = into.attempts[k] ||= [];
    const byId = new Map(cur.map(a => [a.id, a]));
    // an attempt can be updated after the fact (self-grading); keep the copy with more grading done
    list.forEach(a => { const c = byId.get(a.id); if (!c) cur.push(a); else if ((a.pending ?? 0) < (c.pending ?? 0)) Object.assign(c, a); });
    cur.sort((a, b) => a.date - b.date);
  }
  for (const [k, st] of Object.entries(from.qstats || {})) {
    const cur = into.qstats[k];
    if (!cur || qstatStamp(st) > qstatStamp(cur)) into.qstats[k] = st;
  }
  for (const [k, s] of Object.entries(from.progress || {})) {
    const cur = into.progress[k];
    if (!cur || progStamp(s) > progStamp(cur)) into.progress[k] = s;
  }
  for (const [k, ts] of Object.entries(from.flags || {})) {
    if (Math.abs(ts) > Math.abs(into.flags[k] || 0)) into.flags[k] = ts;
  }
  const reset = Math.max(into.resetAt || 0, from.resetAt || 0);
  if (reset) {
    into.resetAt = reset;
    for (const k of Object.keys(into.attempts)) { into.attempts[k] = into.attempts[k].filter(a => a.date > reset); if (!into.attempts[k].length) delete into.attempts[k]; }
    for (const [k, st] of Object.entries(into.qstats)) if (qstatStamp(st) <= reset) delete into.qstats[k];
    for (const [k, p] of Object.entries(into.progress)) if (progStamp(p) <= reset) delete into.progress[k];
    for (const [k, ts] of Object.entries(into.flags)) if (Math.abs(ts) <= reset) delete into.flags[k];
  }
  return into;
}

/* Profile: the copy whose event list was changed most recently wins. */
export function mergeProfile(into, from) {
  if (from && (from.t || 0) > (into.t || 0)) {
    into.events = from.events || [];
    into.t = from.t;
  }
  if (!into.events.includes(into.current)) into.current = into.events[0] || null;
  return into;
}
