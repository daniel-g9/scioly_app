import { $, esc, fmt, r1, pct, fmtTime, fmtDate, colorFor, shuffle, LET, blank, ring, spark, historyChart, toast, burst } from "./util.js";
import { pts, respScore, answerText, yourText, cipherErrors } from "./grading.js";
import { Store, isStarred, liveProgress } from "./store.js";
import { Sync, initSync, signIn, signUp, signOut, syncNow, flush } from "./sync.js";
import { QKEY, loadCatalog, loadEvent } from "./data.js";
import { submitUpload, listUploads, setUploadStatus, fileUrl, ACCEPT, MAX_BYTES } from "./uploads.js";

/* =================== state =================== */
let CAT = null;          // event catalog
let D = null;            // current event's data: { id, ev, topics, tests, test, qby }
let E = null;            // current event's progress bucket in Store
let S = { view: "loading", modal: null, sess: null, filter: { q: "", sort: "recent", key: "all" } };
let tick = null;
let streak = 0;

Store.load();

const chosen = () => Store.d.profile.events.filter(id => CAT.byId[id]?.kind === "written");
const TOPICS = () => D.topics;

async function switchEvent(id) {
  if (S.sess && !S.sess.finished) persist();
  clearInterval(tick);
  S = { ...S, view: "loading", modal: null, sess: null, filter: { q: "", sort: "recent", key: "all" } };
  render();
  try {
    D = await loadEvent(id);
  } catch (e) {
    S.view = "error"; S.error = e.message; render(); return;
  }
  E = Store.ev(id);
  if (Store.d.profile.current !== id) Store.setCurrent(id);
  const c = D.ev.colors || [];
  const st = document.documentElement.style;
  ["--h1", "--h2", "--h3"].forEach((v, i) => c[i] ? st.setProperty(v, c[i]) : st.removeProperty(v));
  document.title = D.ev.name + " Practice";
  S.view = "home"; render(); scrollTo(0, 0);
}

/* =================== sessions =================== */
function newSession(opts) {
  const s = {
    ev: D.id, kind: opts.kind, tid: opts.tid || null, title: opts.title, mode: opts.mode,
    items: opts.qs.map(q => QKEY(q)), idx: 0, resp: {}, start: Date.now(), elapsed: 0,
    limit: opts.mode === "exam" ? (opts.limit || 50) * 60 : null, finished: false, aid: null
  };
  S.sess = s; S.view = "quiz"; S.modal = null;
  persist(); startTick(); render(); scrollTo(0, 0);
}
function persist() {
  const s = S.sess; if (!s) return;
  const bucket = Store.ev(s.ev);
  if (s.kind === "test" && !s.finished) { s.saved = Date.now(); bucket.progress[s.tid] = s; }
  else if (s.kind === "test") bucket.progress[s.tid] = { gone: Date.now() };
  Store.save();
}
function startTick() {
  clearInterval(tick);
  let last = Date.now();
  tick = setInterval(() => {
    const s = S.sess; if (!s || s.finished || S.view !== "quiz") return;
    const now = Date.now(); if (document.visibilityState === "visible") s.elapsed += (now - last) / 1000; last = now;
    const el = $("#timer"); if (el) {
      if (s.limit) { const left = s.limit - s.elapsed; el.textContent = fmtTime(left); el.classList.toggle("low", left < 300); if (left <= 0) { finish(true); return; } }
      else el.textContent = fmtTime(s.elapsed);
    }
    if (Math.round(s.elapsed) % 10 === 0) persist();
  }, 500);
}
const curQ = () => D.qby[S.sess.items[S.sess.idx]];
const isExam = s => s.mode === "exam" && !s.finished;
const R = i => S.sess.resp[S.sess.items[i ?? S.sess.idx]] ||= { v: null, done: false };

function recordQStat(q, frac) {
  const st = E.qstats[QKEY(q)] ||= { n: 0, sum: 0 };
  st.n++; st.sum += frac; st.last = frac; st.t = Date.now();
}
function adjustQStat(q, sc) {
  const st = E.qstats[QKEY(q)]; if (st) { st.sum += sc - st.last; st.last = sc; st.t = Date.now(); }
}
function sessTotals(s) {
  let earned = 0, max = 0, answered = 0, pending = 0; const topics = {};
  s.items.forEach(k => {
    const q = D.qby[k]; if (!q) return; const r = s.resp[k]; const p = pts(q); max += p;
    const sc = respScore(q, r); if (r && r.done) answered++;
    if (r && r.done && sc == null) pending++;
    const e = (sc || 0) * p; earned += e;
    const t = topics[q.topic] ||= [0, 0]; t[0] += e; t[1] += p;
  });
  return { earned, max, answered, pending, topics };
}

/* =================== actions =================== */
function check() {
  const s = S.sess, q = curQ(), r = R();
  if (r.done) return;
  if (q.type !== "free" && blank(r.v)) { nudge(); return; }
  if (isExam(s)) { r.done = false; next(); return; }
  r.done = true;
  const sc = respScore(q, r);
  if (sc != null) { recordQStat(q, sc); streakFx(sc); }
  persist(); render();
}
function streakFx(sc) {
  if (sc >= 1) { streak++; if (streak % 5 === 0) { toast(`🔥 ${streak} in a row!`); burst(60); } }
  else streak = 0;
}
function nudge() { const el = document.querySelector(".answerzone"); if (el) { el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); } }
function go(i) { const s = S.sess; s.idx = Math.max(0, Math.min(s.items.length - 1, i)); persist(); render(); const c = $(".qcard"); if (c && innerWidth < 860) c.scrollIntoView({ behavior: "smooth", block: "start" }); }
function next() { const s = S.sess; if (s.idx < s.items.length - 1) go(s.idx + 1); else render(); }

function finish(auto) {
  const s = S.sess; if (!s) return;
  if (s.finished) { S.view = "results"; render(); scrollTo(0, 0); return; }  // back from reviewing a question
  if (!auto) {
    const un = s.items.filter(k => !(s.resp[k] && (s.resp[k].done || !blank(s.resp[k].v)))).length;
    if (un && !confirm(`${un} question${un > 1 ? "s are" : " is"} unanswered. Finish anyway?`)) return;
  }
  s.items.forEach(k => {
    const q = D.qby[k]; const r = s.resp[k] ||= { v: null, done: false };
    if (!r.done) {
      r.done = true;
      const sc = respScore(q, r); if (sc != null && !blank(r.v)) recordQStat(q, sc);
    }
  });
  s.finished = true; s.finishedAt = Date.now();
  saveAttempt(s);
  persist(); clearInterval(tick);
  S.view = "results"; S.rfilter = "all"; render(); scrollTo(0, 0);
  const t = sessTotals(s); if (pct(t.earned, t.max) >= 80) setTimeout(() => burst(160), 250);
}
function saveAttempt(s) {
  const t = sessTotals(s); const key = s.kind === "test" ? s.tid : "__" + s.kind;
  const list = E.attempts[key] ||= [];
  let a = s.aid && list.find(x => x.id === s.aid);
  if (!a) { a = { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), date: Date.now() }; list.push(a); s.aid = a.id; }
  Object.assign(a, { mode: s.mode, earned: r1(t.earned), max: t.max, pct: pct(t.earned, t.max), dur: Math.round(s.elapsed), n: s.items.length, pending: t.pending, topics: t.topics, title: s.title });
  Store.save();
}

/* =================== views =================== */
function render() {
  const app = $("#app");
  const v = S.view;
  if (v === "loading") app.innerHTML = `<div class="loading"><div class="spinner"></div>Loading…</div>`;
  else if (v === "error") app.innerHTML = `<div class="wrap empty"><h2>Something went wrong</h2><p>${esc(S.error)}</p><p class="faint">If you opened index.html straight from disk, serve the <code>site/</code> folder instead (see README).</p><button class="btn btn-primary" data-act="reload">Try again</button></div>`;
  else if (v === "pick") app.innerHTML = viewPick();
  else if (v === "home") app.innerHTML = viewHome();
  else if (v === "quiz") app.innerHTML = viewQuiz();
  else if (v === "results") app.innerHTML = viewResults();
  if (S.modal) app.insertAdjacentHTML("beforeend", S.modal());
  const tabs = $(".evtabs"), on = $(".evtab.on");  // keep the active event visible in the scrolling tab row
  if (tabs && on && (on.offsetLeft < tabs.scrollLeft || on.offsetLeft + on.offsetWidth > tabs.scrollLeft + tabs.clientWidth))
    tabs.scrollLeft = on.offsetLeft - (tabs.clientWidth - on.offsetWidth) / 2;
  const f = document.querySelector("[data-autofocus]"); if (f && v === "quiz") f.focus({ preventScroll: true });
}

/* ---------- event picker ---------- */
function viewPick() {
  const sel = S.pickSel, first = !chosen().length;
  const written = CAT.events.filter(e => e.kind === "written").sort((a, b) => (b.tests > 0) - (a.tests > 0) || a.name.localeCompare(b.name));
  const other = CAT.events.filter(e => e.kind !== "written");
  const cardHTML = e => {
    const on = sel.has(e.id), can = e.kind === "written";
    return `<button class="pickcard ${on ? "on" : ""}" data-act="picktoggle" data-ev="${e.id}" ${can ? "" : "disabled"}>
      <span class="ic">${e.icon || "📘"}</span>
      <span style="min-width:0"><b>${esc(e.name)}</b><span>${!can ? ({ build: "Build event, no written test", lab: "Lab event, not included" }[e.kind] || "Hands-on, no written test") : e.tests ? `${e.tests} tests · ${e.questions.toLocaleString()} questions` : "No tests added yet"}</span></span>
      ${can ? `<span class="ck">${on ? "✓" : ""}</span>` : ""}</button>`;
  };
  return `<div class="pickwrap">
    <div class="faint" style="font-size:12.5px;letter-spacing:.14em;text-transform:uppercase;font-weight:600">Science Olympiad · Division C · ${CAT.season}</div>
    <h1>${first ? "Which events are you doing?" : "Edit your events"}</h1>
    <p class="muted" style="margin:0">Pick your events and switch between them from the top of the page. You can change this any time.</p>
    ${first && Sync.enabled && !Sync.user ? `<div class="needs" style="background:var(--brandsoft)"><span>Already have an account? Sign in and your events and progress come with you.</span><button class="btn btn-sm btn-primary" data-act="account">Sign in</button></div>` : ""}
    <div class="pickgrid">${written.map(cardHTML).join("")}</div>
    <p class="picksub">Build, lab and hands-on events</p>
    <div class="pickgrid">${other.map(cardHTML).join("")}</div>
    <div class="stickyfoot"><span class="muted">${sel.size} event${sel.size === 1 ? "" : "s"} selected</span>
      <div style="display:flex;gap:10px">${first ? `<button class="btn btn-ghost" data-act="import">Import a backup</button>` : `<button class="btn btn-ghost" data-act="pickcancel">Cancel</button>`}
      <button class="btn btn-primary" data-act="picksave" ${sel.size ? "" : "disabled"}>${first ? "Start practicing →" : "Save"}</button></div></div>
  </div>`;
}

/* ---------- home ---------- */
function globalStats() {
  let attempts = 0, best = [], tested = 0;
  for (const t of D.tests) { const a = E.attempts[t.id]; if (a && a.length) { tested++; attempts += a.length; best.push(Math.max(...a.map(x => x.pct))); } }
  attempts += (E.attempts.__mix || []).length + (E.attempts.__review || []).length;
  const qs = Object.entries(E.qstats).filter(([k]) => D.qby[k]).map(([, x]) => x);
  const nAns = qs.reduce((a, x) => a + x.n, 0);
  const acc = qs.length ? Math.round(100 * qs.reduce((a, x) => a + x.last, 0) / qs.length) : null;
  return { attempts, tested, nAns, acc };
}
function topicMastery() {
  const m = {}; Object.keys(TOPICS()).forEach(k => m[k] = [0, 0, 0]);
  for (const [k, st] of Object.entries(E.qstats)) { const q = D.qby[k]; if (!q || !m[q.topic]) continue; const p = pts(q); m[q.topic][0] += st.last * p; m[q.topic][1] += p; m[q.topic][2]++; }
  return m;
}
const missedKeys = () => Object.entries(E.qstats).filter(([k, st]) => D.qby[k] && st.last < 1).map(([k]) => k);
const isDark = () => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);

function heroHTML(inner) {
  return `<header class="hero"><div class="wrap">
    <div class="topbar">
      <div class="evbar"><div class="evtabs">${chosen().map(id => { const e = CAT.byId[id];
        return `<button class="evtab ${id === D.id ? "on" : ""}" data-act="switch" data-ev="${id}">${e.icon || ""} ${esc(e.name)}</button>`; }).join("")}
        <button class="evtab add" data-act="pickopen" title="Add or remove events">＋ Events</button></div></div>
      <div style="display:flex;gap:8px;flex:none">${accountBtn()}<button class="iconbtn" data-act="theme" title="Toggle theme">${isDark() ? "☀️" : "🌙"}</button><button class="iconbtn" data-act="settings" title="Data & settings">⚙️</button></div>
    </div>
    ${inner}
  </div>
  <svg class="waves" viewBox="0 0 2400 70" preserveAspectRatio="none" style="width:200%">
    <path class="wave1" d="M0 35 Q 150 5 300 35 T 600 35 T 900 35 T 1200 35 T 1500 35 T 1800 35 T 2100 35 T 2400 35 V70 H0Z"/>
    <path class="wave2" d="M0 45 Q 100 25 200 45 T 400 45 T 600 45 T 800 45 T 1000 45 T 1200 45 T 1400 45 T 1600 45 T 1800 45 T 2000 45 T 2200 45 T 2400 45 V70 H0Z"/>
    <path d="M0 58 Q 200 46 400 58 T 800 58 T 1200 58 T 1600 58 T 2000 58 T 2400 58 V70 H0Z"/>
  </svg></header>`;
}

function viewHome() {
  const ev = D.ev, TESTS = D.tests;
  const total = TESTS.reduce((a, t) => a + t.qs.length, 0);
  const title = `<div class="eyebrow" style="margin-top:18px">Science Olympiad · Division C · ${CAT.season}</div>
    <h1>${esc(ev.name)}${ev.subtitle ? " · " + esc(ev.subtitle) : ""}</h1>`;
  if (!TESTS.length) return heroHTML(title + `<p>No practice tests have been added for this event yet.</p>`) +
    `<main class="wrap"><div class="panel empty" style="margin-top:-40px;position:relative;z-index:2"><div style="font-size:40px">${ev.icon || "📘"}</div><h2 style="font-family:var(--serif)">Tests coming soon</h2><p>Once tests for ${esc(ev.name)} are converted they'll show up here, and your progress will be tracked the same way as your other events.</p>${Sync.enabled ? `<button class="btn btn-primary" data-act="upopen" style="margin-top:6px">＋ Upload a ${esc(ev.name)} test</button>` : ""}</div></main>`;

  const g = globalStats(), tm = topicMastery(), missed = missedKeys().length;
  const flags = Object.keys(E.flags).filter(k => D.qby[k] && isStarred(E, k)).length;
  const f = S.filter;
  let list = TESTS.filter(t => !f.q || (t.title + " " + (t.tournament || "") + " " + (t.year || "")).toLowerCase().includes(f.q.toLowerCase()));
  if (f.key === "official") list = list.filter(t => t.officialKey === true);
  if (f.key === "claude") list = list.filter(t => t.officialKey !== true);
  if (f.key === "new") list = list.filter(t => !(E.attempts[t.id] || []).length);
  const best = t => { const a = E.attempts[t.id] || []; return a.length ? Math.max(...a.map(x => x.pct)) : -1; };
  const last = t => { const a = E.attempts[t.id] || []; return a.length ? a.at(-1).date : 0; };
  if (f.sort === "recent") list.sort((a, b) => last(b) - last(a) || (b.year || 0) - (a.year || 0));
  if (f.sort === "best") list.sort((a, b) => best(b) - best(a));
  if (f.sort === "worst") list.sort((a, b) => (best(a) < 0 ? 999 : best(a)) - (best(b) < 0 ? 999 : best(b)));
  if (f.sort === "name") list.sort((a, b) => a.title.localeCompare(b.title));
  if (f.sort === "size") list.sort((a, b) => b.qs.length - a.qs.length);
  return heroHTML(title + `<p>${TESTS.length} past tournament tests · ${total.toLocaleString()} questions. Pick a test and answer interactively. Your scores are saved as you go.</p>`) + `
  <main class="wrap">
    <div class="stats">
      <div class="stat"><b>${g.tested}<small class="faint" style="font-size:15px"> / ${TESTS.length}</small></b><span>Tests attempted</span></div>
      <div class="stat"><b>${g.attempts}</b><span>Total attempts</span></div>
      <div class="stat"><b>${g.nAns.toLocaleString()}</b><span>Questions answered</span></div>
      <div class="stat"><b style="color:${g.acc == null ? "inherit" : colorFor(g.acc)}">${g.acc == null ? "—" : g.acc + "%"}</b><span>Accuracy (latest try per question)</span></div>
    </div>
    <div class="row2">
      <section class="panel">
        <h2>Topic mastery</h2><p class="muted" style="margin:0 0 12px;font-size:13.5px">Based on your latest answer to every question you've seen. Click a topic to drill it.</p>
        ${Object.entries(TOPICS()).map(([k, name]) => { const [e, m, n] = tm[k]; const p = m ? pct(e, m) : null;
          return `<div class="topicrow" data-act="drill" data-topic="${k}" title="${n} questions answered">
            <div class="tl"><i>${k}</i>${esc(name)}</div>
            <div class="bar"><div style="width:${p ?? 0}%;background:${p == null ? "transparent" : colorFor(p)}"></div></div>
            <div class="pct">${p == null ? "—" : p + "%"}</div></div>`; }).join("")}
      </section>
      <section class="panel">
        <h2>Practice modes</h2><p class="muted" style="margin:0 0 12px;font-size:13.5px">Mix questions from every ${esc(ev.name)} test.</p>
        <div class="modes">
          <button class="mode" data-act="mixopen"><div class="ic">🎲</div><div><b>Mixed practice</b><span>Random questions from all ${TESTS.length} tests, filtered by topic</span></div></button>
          <button class="mode" data-act="review" ${missed ? "" : "disabled style='opacity:.55'"}><div class="ic">🎯</div><div><b>Review missed questions</b><span>${missed ? missed + " question" + (missed > 1 ? "s" : "") + " you haven't gotten right yet" : "Nothing missed yet. Take a test first"}</span></div></button>
          <button class="mode" data-act="flagged" ${flags ? "" : "disabled style='opacity:.55'"}><div class="ic">⭐</div><div><b>Starred questions</b><span>${flags ? flags + " starred" : "Star questions during a test to save them here"}</span></div></button>
        </div>
      </section>
    </div>
    <div class="sechead"><div><h2>Tests</h2><span class="muted" style="font-size:13.5px">${list.length} shown</span></div>
      <div class="tools">
        ${Sync.enabled ? `<button class="btn btn-ghost" data-act="upopen" title="Send us a test to add">＋ Add a test</button>` : ""}
        <input class="search" id="search" placeholder="Search tournaments…" value="${esc(f.q)}">
        <select class="sel" id="fkey"><option value="all">All tests</option><option value="official" ${f.key === "official" ? "selected" : ""}>Official answer key</option><option value="claude" ${f.key === "claude" ? "selected" : ""}>Claude-written answers</option><option value="new" ${f.key === "new" ? "selected" : ""}>Not attempted</option></select>
        <select class="sel" id="fsort"><option value="recent">Recently taken</option><option value="best" ${f.sort === "best" ? "selected" : ""}>Best score</option><option value="worst" ${f.sort === "worst" ? "selected" : ""}>Lowest score</option><option value="name" ${f.sort === "name" ? "selected" : ""}>Name</option><option value="size" ${f.sort === "size" ? "selected" : ""}>Most questions</option></select>
      </div></div>
    <div class="grid">${list.map(card).join("") || `<div class="empty">No tests match.</div>`}</div>
    <footer><span>${Sync.user ? "Progress syncs to your account across devices." : Sync.enabled ? "Progress is saved in this browser. Sign in to sync it across devices." : "Progress is saved in this browser. Use ⚙️ to back it up."}</span><span>Answers marked <span class="pill ai">Claude</span> were worked out by Claude where no official key existed.</span></footer>
  </main>`;
}
function card(t) {
  const a = E.attempts[t.id] || [], best = a.length ? Math.max(...a.map(x => x.pct)) : null, lastA = a.at(-1);
  const prog = liveProgress(E, t.id);
  const keyPill = t.officialKey === true ? `<span class="pill key">✓ Official key</span>` : t.officialKey === "partial" ? `<span class="pill warn">Partial key</span>` : `<span class="pill ai">Claude answers</span>`;
  return `<button class="tcard" data-act="open" data-tid="${t.id}">
    ${prog ? `<span class="pill warn resume">● In progress</span>` : ""}
    <div><h3>${esc(t.title)}</h3></div>
    <div class="meta">${t.year ? `<span class="pill">${t.year}</span>` : ""}${t.division ? `<span class="pill">Div ${esc(t.division)}</span>` : ""}<span class="pill">${t.qs.length} Qs · ${r1(t.maxPts)} pts</span>${keyPill}</div>
    <div class="bottom">${ring(best, 62)}<div class="hist">${a.length ? `<b style="color:var(--ink)">Best ${best}%</b> · ${a.length} attempt${a.length > 1 ? "s" : ""}<br>Last: ${lastA.pct}% on ${fmtDate(lastA.date)}${spark(a.slice(-12).map(x => x.pct))}` : `Not attempted yet<br><span class="faint">Your scores will appear here</span>`}</div></div>
  </button>`;
}

/* ---------- modals ---------- */
function modalStart(t) {
  const prog = liveProgress(E, t.id), a = E.attempts[t.id] || [];
  S.startOpts ||= { mode: "practice", shuffle: false };
  const o = S.startOpts, T = TOPICS();
  const topicsIn = [...new Set(t.qs.map(q => q.topic))].filter(Boolean).sort();
  return () => `<div class="overlay" data-act="close"><div class="modal" data-stop>
    <div class="faint" style="font-size:12.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase">${t.year || ""} ${t.division ? "· Division " + esc(t.division) : ""}</div>
    <h2>${esc(t.title)}</h2>
    <p class="muted" style="margin:4px 0 0">${t.qs.length} questions · ${r1(t.maxPts)} points · ${t.timeLimit || 50} min</p>
    ${t.notes ? `<p style="font-size:13.5px;background:var(--bg2);padding:10px 12px;border-radius:10px">${esc(t.notes)}</p>` : ""}
    ${t.officialKey !== true ? `<p style="font-size:13px;background:var(--brandsoft);padding:10px 12px;border-radius:10px;margin-top:10px">${t.officialKey === "partial" ? "Some answers" : "Answers"} were worked out and checked by Claude because ${t.officialKey === "partial" ? "the key was incomplete" : "no official key was available"}. ${t.aiCount} question${t.aiCount === 1 ? "" : "s"} are labeled <b>Claude</b> so you know which ones.</p>` : ""}
    <div class="chips">${topicsIn.map(k => `<span class="chip" title="${esc(T[k])}">${k} · ${esc(T[k])}</span>`).join("")}</div>
    <div class="opts">
      <button class="opt ${o.mode === "practice" ? "on" : ""}" data-act="setmode" data-mode="practice"><b>🧪 Practice</b><span>Instant feedback and an explanation after every question</span></button>
      <button class="opt ${o.mode === "exam" ? "on" : ""}" data-act="setmode" data-mode="exam"><b>⏱️ Exam</b><span>${t.timeLimit || 50}-minute timer, all results at the end</span></button>
    </div>
    <label class="chk"><input type="checkbox" id="optShuffle" ${o.shuffle ? "checked" : ""}> Shuffle question order</label>
    ${a.length ? `<p class="faint" style="font-size:13px;margin:8px 0 0">Previous: ${a.slice(-5).reverse().map(x => `<b style="color:${colorFor(x.pct)}">${x.pct}%</b> <span>(${fmtDate(x.date)})</span>`).join(" · ")}</p>` : ""}
    <div class="mfoot">
      ${prog ? `<button class="btn btn-ghost" data-act="discard" data-tid="${t.id}">Discard saved progress</button><button class="btn btn-primary" data-act="resume" data-tid="${t.id}">Resume (${Object.values(prog.resp).filter(r => r.done || !blank(r.v)).length}/${prog.items.length})</button>`
            : `<button class="btn btn-ghost" data-act="close">Cancel</button><button class="btn btn-primary" data-act="start" data-tid="${t.id}">Start test →</button>`}
    </div></div></div>`;
}
function modalMix(preTopic) {
  S.mixOpts = { topics: new Set(preTopic ? [preTopic] : Object.keys(TOPICS())), n: 20, mode: "practice", unseen: false, officialOnly: false };
  return () => { const o = S.mixOpts;
    const pool = mixPool(); return `<div class="overlay" data-act="close"><div class="modal" data-stop>
    <h2>🎲 Mixed practice</h2><p class="muted" style="margin:4px 0 6px">Random questions across all ${esc(D.ev.name)} tests.</p>
    <b style="font-size:13.5px">Topics</b>
    <div class="chips">${Object.entries(TOPICS()).map(([k, n]) => `<button class="chip ${o.topics.has(k) ? "on" : ""}" data-act="mixtopic" data-topic="${k}">${k} · ${esc(n)}</button>`).join("")}</div>
    <div style="display:flex;gap:6px;margin:-2px 0 8px"><button class="linkbtn" data-act="mixall">All</button><button class="linkbtn" data-act="mixnone">None</button></div>
    <b style="font-size:13.5px">Number of questions</b>
    <div class="chips">${[10, 20, 40, 75].map(n => `<button class="chip ${o.n === n ? "on" : ""}" data-act="mixn" data-n="${n}">${n}</button>`).join("")}</div>
    <label class="chk"><input type="checkbox" id="mixUnseen" ${o.unseen ? "checked" : ""}> Only questions I haven't answered yet</label>
    <label class="chk"><input type="checkbox" id="mixOfficial" ${o.officialOnly ? "checked" : ""}> Only official-key answers</label>
    <label class="chk"><input type="checkbox" id="mixExam" ${o.mode === "exam" ? "checked" : ""}> Exam mode (no feedback until the end)</label>
    <p class="faint" style="font-size:13px">${pool.length.toLocaleString()} questions match.</p>
    <div class="mfoot"><button class="btn btn-ghost" data-act="close">Cancel</button><button class="btn btn-primary" data-act="mixstart" ${pool.length ? "" : "disabled"}>Start ${Math.min(o.n, pool.length)} questions →</button></div>
  </div></div>`; };
}
function mixPool() {
  const o = S.mixOpts;
  return D.tests.flatMap(t => t.qs).filter(q => o.topics.has(q.topic) && (!o.unseen || !E.qstats[QKEY(q)]) && (!o.officialOnly || q.answerSource !== "claude"));
}
function modalSettings() {
  return () => `<div class="overlay" data-act="close"><div class="modal" data-stop>
    <h2>Data & settings</h2>
    <p class="muted">Your scores are saved in this browser. Export a backup to move them to another computer or browser. Backups from the old Dynamic Planet site can be imported too.</p>
    <div style="display:grid;gap:10px;margin-top:14px">
      <button class="btn btn-ghost" data-act="export">⬇️ Export progress backup (.json)</button>
      <button class="btn btn-ghost" data-act="import">⬆️ Import progress backup</button>
      <button class="btn btn-ghost" data-act="reset" style="color:var(--bad)">🗑️ Reset ${esc(D.ev.name)} progress</button>
      <button class="btn btn-ghost" data-act="resetall" style="color:var(--bad)">🗑️ Reset everything</button>
    </div>
    <p class="faint" style="font-size:12.5px;margin-top:16px">Keyboard in tests: <span class="kbd"><kbd>A</kbd>–<kbd>E</kbd> or <kbd>1</kbd>–<kbd>5</kbd> choose · <kbd>Enter</kbd> check / next · <kbd>←</kbd><kbd>→</kbd> move · <kbd>S</kbd> star</span></p>
    <div class="mfoot"><button class="btn btn-primary" data-act="close">Done</button></div></div></div>`;
}

/* ---------- account ---------- */
function accountBtn() {
  if (!Sync.enabled) return "";
  const u = Sync.user;
  const dot = !u ? "" : Sync.status === "error" ? "var(--bad)" : Sync.status === "offline" ? "var(--mid)" : Sync.status === "syncing" ? "var(--accent)" : "var(--good)";
  return `<button class="iconbtn acctbtn" data-act="account" title="${u ? "Account: " + esc(u.name) : "Sign in"}">${u ? esc(u.name.slice(0, 1).toUpperCase()) : "👤"}${dot ? `<i style="background:${dot}"></i>` : ""}</button>`;
}
function syncLine() {
  const s = Sync.status;
  if (s === "syncing") return "Syncing…";
  if (s === "offline") return "Offline. Changes are saved here and will sync when you're back online.";
  if (s === "error") return "Sync problem: " + esc(Sync.error || "unknown error");
  if (Sync.lastSync) return "Synced " + (Date.now() - Sync.lastSync < 60000 ? "just now" : "at " + new Date(Sync.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
  return "";
}
function modalAccount() {
  S.auth ||= { mode: "signin", email: "", name: "", err: "", busy: false };
  return () => {
    const u = Sync.user, A = S.auth;
    if (u) return `<div class="overlay" data-act="close"><div class="modal" data-stop>
      <h2>${esc(u.name)}</h2>
      <p class="muted" style="margin:2px 0 14px">${esc(u.email)}</p>
      <p style="font-size:14px;background:var(--bg2);padding:10px 12px;border-radius:10px;margin:0">Your events and progress sync to this account, so you can pick up on any device.<br><span class="faint" id="syncline">${syncLine()}</span></p>
      ${u.admin ? `<button class="btn btn-ghost" data-act="upadmin" style="width:100%;justify-content:center;margin-top:12px">📥 Uploaded tests</button>` : ""}
      <div class="mfoot"><button class="btn btn-ghost" data-act="signout">Sign out</button><button class="btn btn-ghost" data-act="syncnow">Sync now</button><button class="btn btn-primary" data-act="close">Done</button></div></div></div>`;
    const up = A.mode === "signup";
    return `<div class="overlay" data-act="close"><div class="modal" data-stop>
      <h2>${up ? "Create an account" : "Sign in"}</h2>
      <p class="muted" style="margin:2px 0 14px">${up ? "Your progress in this browser moves into the new account." : "Your events and progress will sync to this device."}</p>
      <form id="authform" style="display:grid;gap:10px">
        ${up ? `<input class="inp" id="aname" placeholder="Your name" autocomplete="name" value="${esc(A.name)}" required>` : ""}
        <input class="inp" id="aemail" type="email" placeholder="Email" autocomplete="email" value="${esc(A.email)}" required>
        <input class="inp" id="apass" type="password" placeholder="Password (6+ characters)" autocomplete="${up ? "new-password" : "current-password"}" minlength="6" required>
        ${A.err ? `<div class="fb no" style="margin:0;padding:10px 12px"><p style="margin:0">${esc(A.err)}</p></div>` : ""}
        <button class="btn btn-primary" type="submit" style="justify-content:center" ${A.busy ? "disabled" : ""}>${A.busy ? "Please wait…" : up ? "Create account" : "Sign in"}</button>
      </form>
      <p style="text-align:center;font-size:14px;margin:14px 0 0">${up ? `Already have an account? <button class="linkbtn" data-act="authmode" data-m="signin">Sign in</button>` : `New here? <button class="linkbtn" data-act="authmode" data-m="signup">Create an account</button>`}</p>
    </div></div>`;
  };
}
async function submitAuth() {
  const A = S.auth, up = A.mode === "signup";
  A.email = $("#aemail").value.trim(); if (up) A.name = $("#aname").value.trim();
  const pw = $("#apass").value;
  A.err = ""; A.busy = true; render();
  try {
    if (up) await signUp(A.email, pw, A.name); else await signIn(A.email, pw);
    S.auth = null; S.modal = null;
    toast(up ? "Account created ✓" : "Signed in ✓");
    afterSyncedData(true);
  } catch (e) {
    A.err = e.message; A.busy = false; render();
    $("#apass")?.focus();
  }
}
/* New data arrived from the cloud: refresh whatever is on screen without interrupting a test. */
function afterSyncedData(force) {
  const evs = chosen();
  if (S.view === "pick" && evs.length && (force || !S.modal)) {
    switchEvent(evs.includes(Store.d.profile.current) ? Store.d.profile.current : evs[0]); return;
  }
  if (D && evs.length && !evs.includes(D.id) && S.view !== "quiz") { switchEvent(evs[0]); return; }
  if (D) E = Store.ev(D.id);
  if (S.view === "home" || S.view === "pick" || S.view === "results") render();
  else if (S.view === "quiz") { const b = $(".acctbtn"); if (b) b.outerHTML = accountBtn(); }
}

/* ---------- uploads ---------- */
const evName = id => CAT.byId[id]?.name || id;
const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
const statusPill = st => st === "converted" ? `<span class="pill key">✓ Added</span>` : st === "rejected" ? `<span class="pill">Not added</span>` : `<span class="pill warn">Waiting</span>`;

function modalUpload() {
  return () => {
    const U = S.up;
    if (!Sync.user) return `<div class="overlay" data-act="close"><div class="modal" data-stop>
      <h2>Add a test</h2><p class="muted">Sign in first so we know who sent it, and you can see when it's been added.</p>
      <div class="mfoot"><button class="btn btn-ghost" data-act="close">Cancel</button><button class="btn btn-primary" data-act="account">Sign in</button></div></div></div>`;
    if (U.done) return `<div class="overlay" data-act="close"><div class="modal" data-stop>
      <div style="font-size:40px">📬</div><h2>Thanks!</h2>
      <p class="muted">Your ${esc(evName(U.ev))} test was uploaded. It'll show up on the site once it's been converted. You can check its status here any time.</p>
      <div class="mfoot"><button class="btn btn-ghost" data-act="upagain">Upload another</button><button class="btn btn-primary" data-act="close">Done</button></div></div></div>`;
    const written = CAT.events.filter(e => e.kind === "written").sort((a, b) => a.name.localeCompare(b.name));
    const files = U.files || [];
    return `<div class="overlay" data-act="close"><div class="modal" data-stop>
      <h2>Add a test</h2>
      <p class="muted" style="margin:2px 0 14px">Upload a past tournament test and we'll turn it into a practice test. Include the answer key if you have it.</p>
      <form id="upform" style="display:grid;gap:10px">
        <label class="upl">Event<select class="inp" id="upEv">${written.map(e => `<option value="${e.id}" ${e.id === U.ev ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select></label>
        <div style="display:grid;grid-template-columns:1fr 110px;gap:10px">
          <label class="upl">Tournament<input class="inp" id="upTour" placeholder="e.g. MIT Invitational" value="${esc(U.tournament)}"></label>
          <label class="upl">Year<input class="inp" id="upYear" inputmode="numeric" placeholder="2025" value="${esc(U.year)}"></label>
        </div>
        <label class="upl">Files<span class="upfiles"><span class="btn btn-ghost btn-sm">Choose files</span><span class="faint">${files.length ? files.map(f => esc(f.name) + " (" + fmtSize(f.size) + ")").join(", ") : "PDF, Word or images · up to 50 MB each"}</span><input type="file" id="upFiles" accept="${ACCEPT}" multiple></span></label>
        <label class="upl">Notes <span class="faint" style="font-weight:400">(optional)</span><textarea class="inp" id="upNotes" style="min-height:70px" placeholder="e.g. the key is the second file, or pages 3-4 are missing">${esc(U.notes)}</textarea></label>
        ${U.err ? `<div class="fb no" style="margin:0;padding:10px 12px"><p style="margin:0">${esc(U.err)}</p></div>` : ""}
        <div class="mfoot" style="margin-top:4px"><button class="btn btn-ghost" type="button" data-act="close">Cancel</button><button class="btn btn-primary" type="submit" ${U.busy || !files.length ? "disabled" : ""}>${U.busy ? esc(U.busy) : "Upload"}</button></div>
      </form>
      ${myUploadsHTML()}
    </div></div>`;
  };
}
function myUploadsHTML() {
  const L = S.myUploads;
  if (L === undefined || (L && !L.length)) return "";
  if (L === null) return `<p class="faint" style="font-size:13px;margin-top:16px">Loading your uploads…</p>`;
  return `<div style="margin-top:20px;border-top:1px solid var(--line);padding-top:14px"><b style="font-size:14px">Your uploads</b>
    <div class="uplist">${L.map(x => `<div class="uprow"><div><b>${esc(evName(x.event))}</b> · ${esc(x.tournament || "Untitled")}${x.year ? " " + x.year : ""}<div class="faint" style="font-size:12.5px">${fmtDate(Date.parse(x.created_at))} · ${x.files.length} file${x.files.length === 1 ? "" : "s"}</div></div>${statusPill(x.status)}</div>`).join("")}</div></div>`;
}
async function loadMyUploads() {
  S.myUploads = null; render();
  try { S.myUploads = await listUploads({ mine: true }); } catch (e) { S.myUploads = undefined; }
  if (S.up) render();
}
async function doUpload() {
  const U = S.up;
  U.err = ""; U.busy = "Uploading…"; render();
  try {
    await submitUpload({ event: U.ev, tournament: U.tournament.trim(), year: U.year.trim(), notes: U.notes.trim(), files: U.files },
      msg => { U.busy = msg; const b = document.querySelector('#upform [type=submit]'); if (b) b.textContent = msg; });
    U.done = true; U.busy = false; render();
    listUploads({ mine: true }).then(L => { S.myUploads = L; }).catch(() => {});
  } catch (e) { U.err = e.message; U.busy = false; render(); }
}

function modalUploadsAdmin() {
  return () => {
    const L = S.adminUploads, f = S.adminFilter || "pending";
    const rows = (L || []).filter(x => f === "all" || x.status === f);
    const n = st => (L || []).filter(x => x.status === st).length;
    return `<div class="overlay" data-act="close"><div class="modal" data-stop style="max-width:680px">
      <h2>📥 Uploaded tests</h2>
      <p class="muted" style="margin:2px 0 10px">To convert the waiting ones, open Claude Code in this project and say <b>"convert the new uploads"</b>.</p>
      <div class="chips">${[["pending", "Waiting · " + n("pending")], ["converted", "Added · " + n("converted")], ["rejected", "Not added · " + n("rejected")], ["all", "All"]].map(([k, l]) => `<button class="chip ${f === k ? "on" : ""}" data-act="upfilter" data-f="${k}">${l}</button>`).join("")}</div>
      ${L == null ? `<div class="loading" style="padding:30px"><div class="spinner"></div></div>` : !rows.length ? `<div class="empty">Nothing here.</div>` :
        `<div class="uplist">${rows.map(x => `<div class="uprow" style="align-items:flex-start"><div style="min-width:0">
          <b>${esc(evName(x.event))}</b> · ${esc(x.tournament || "Untitled")}${x.year ? " " + x.year : ""} ${statusPill(x.status)}
          <div class="faint" style="font-size:12.5px">From ${esc(x.uploader || "unknown")} · ${fmtDate(Date.parse(x.created_at))}</div>
          ${x.notes ? `<div style="font-size:13.5px;margin-top:4px">“${esc(x.notes)}”</div>` : ""}
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${x.files.map(fl => `<button class="chip" data-act="upfile" data-path="${esc(fl.path)}">📄 ${esc(fl.name)} <span class="faint">${fmtSize(fl.size)}</span></button>`).join("")}</div></div>
          <div style="display:flex;flex-direction:column;gap:6px;flex:none">${x.status !== "converted" ? `<button class="btn btn-ghost btn-sm" data-act="upstatus" data-id="${x.id}" data-st="converted">Mark added</button>` : ""}${x.status !== "rejected" ? `<button class="btn btn-ghost btn-sm" data-act="upstatus" data-id="${x.id}" data-st="rejected">Not adding</button>` : ""}${x.status !== "pending" ? `<button class="btn btn-ghost btn-sm" data-act="upstatus" data-id="${x.id}" data-st="pending">Back to waiting</button>` : ""}</div>
        </div>`).join("")}</div>`}
      <div class="mfoot"><button class="btn btn-primary" data-act="close">Done</button></div></div></div>`;
  };
}
async function loadAdminUploads() {
  S.adminUploads = null; render();
  try { S.adminUploads = await listUploads(); } catch (e) { S.adminUploads = []; toast("Couldn't load uploads: " + e.message); }
  render();
}

/* ---------- quiz ---------- */
function viewQuiz() {
  const s = S.sess, q = curQ(), r = R(), n = s.items.length, T = TOPICS();
  const t = sessTotals(s), exam = isExam(s);
  const sec = D.test[q.tid].sections[q.si] || {};
  const done = r.done, sc = respScore(q, r);
  const flagged = isStarred(E, QKEY(q));
  const answeredN = s.items.filter(k => { const x = s.resp[k]; return x && (x.done || !blank(x.v)); }).length;
  return `
  <div class="qtop"><div class="wrap">
    <button class="btn btn-ghost btn-sm" data-act="home" title="Save & exit">← Menu</button>
    <div class="ttl">${esc(s.title)}<small>${s.finished ? "Reviewing answers" : exam ? "Exam mode" : "Practice mode"} · Question ${s.idx + 1} of ${n}</small></div>
    <span class="timer" id="timer">${s.limit ? fmtTime(s.limit - s.elapsed) : fmtTime(s.elapsed)}</span>
    <button class="btn btn-primary btn-sm" data-act="finish">${s.finished ? "Results" : "Finish"}</button>
  </div><div class="prog"><div style="width:${100 * answeredN / n}%"></div></div></div>
  <div class="wrap qlayout">
    <aside class="nav">
      <h4>Questions</h4>
      <div class="navgrid">${s.items.map((k, i) => { const qq = D.qby[k], rr = s.resp[k]; let c = "";
        if (rr && rr.done && !exam) { const x = respScore(qq, rr); c = x == null ? "ans" : x >= 1 ? "ok" : x <= 0 ? "no" : "part"; }
        else if (rr && (rr.done || !blank(rr.v))) c = "ans";
        const lbl = String(s.kind === "test" ? qq.num : i + 1);
        return `<button class="nq ${c} ${i === s.idx ? "cur" : ""} ${isStarred(E, k) ? "flag" : ""} ${lbl.length > 3 ? "wide" : ""}" data-act="goto" data-i="${i}" title="${esc(lbl + (T[qq.topic] ? " · " + T[qq.topic] : ""))}">${esc(lbl)}</button>`; }).join("")}</div>
      <div class="legend">${exam ? `<span><i style="background:var(--brandsoft)"></i>Answered</span>` : `<span><i style="background:var(--good)"></i>Right</span><span><i style="background:var(--mid)"></i>Partial</span><span><i style="background:var(--bad)"></i>Wrong</span>`}<span><i style="background:var(--accent);border-radius:50%"></i>Starred</span></div>
      ${exam ? `<div class="navscore"><b>${answeredN}</b> / ${n} answered</div>` : `<div class="navscore"><b>${r1(t.earned)}</b> <span class="muted">/ ${r1(s.items.filter(k => s.resp[k] && s.resp[k].done).reduce((a, k) => a + pts(D.qby[k]), 0))} pts so far</span>${t.pending ? `<div class="faint" style="font-size:12px">${t.pending} written answer(s) awaiting self-grade</div>` : ""}</div>`}
    </aside>
    <section>
      <div class="qcard" id="qcard">
        <div class="qhead">
          <span class="qnum">${s.kind === "test" ? "Question " + esc(q.num) : esc(D.test[q.tid].title) + " · Q" + esc(q.num)}</span>
          <span class="pill">${pts(q)} pt${pts(q) === 1 ? "" : "s"}</span>
          ${q.topic ? `<span class="pill" title="${esc(T[q.topic])}">${q.topic} · ${esc(T[q.topic] || "")}</span>` : ""}
          ${q.type === "multi" ? `<span class="pill warn">Select all that apply</span>` : ""}
          <span style="margin-left:auto"></span>
          <button class="btn btn-ghost btn-sm flagbtn ${flagged ? "on" : ""}" data-act="flag" title="Star this question (S)">${flagged ? "★ Starred" : "☆ Star"}</button>
        </div>
        ${sec.title ? `<div class="sectitle" style="margin:-6px 0 10px">${esc(sec.title)}</div>` : ""}
        ${sec.context ? `<details class="ctx" ${q.context ? "" : "open"}><summary>Section info</summary><div style="margin-top:6px">${fmt(sec.context)}</div></details>` : ""}
        ${q.context ? `<div class="ctx">${fmt(q.context)}</div>` : ""}
        <div class="prompt">${fmt(q.prompt)}</div>
        ${q.ciphertext ? `<pre class="ctext${q.noWrap || /^ +\S/m.test(q.ciphertext) ? " nowrap" : ""}">${esc(q.ciphertext)}</pre>` : ""}
        ${q.img && q.img.length ? `<div class="figs">${q.img.map(src => `<img src="${esc(src)}" alt="Figure for question ${esc(q.num)}" data-act="zoom" loading="lazy">`).join("")}</div>` : ""}
        <div class="answerzone">${answerUI(q, r, exam)}</div>
        ${done && !exam ? feedback(q, r, sc) : ""}
        <div class="qact">
          <div class="l"><button class="btn btn-ghost btn-sm" data-act="prev" ${s.idx ? "" : "disabled"}>← Prev</button><span class="kbd">${q.type === "mc" ? "<kbd>A</kbd>–<kbd>" + LET[q.choices.length - 1] + "</kbd> to pick · " : ""}<kbd>Enter</kbd> ${done || exam ? "next" : "check"}</span></div>
          <div class="r">${actionBtns(q, r, exam)}</div>
        </div>
      </div>
    </section>
  </div>`;
}
function answerUI(q, r, exam) {
  const done = r.done && !exam;
  if (q.type === "mc" || q.type === "multi") {
    const multi = q.type === "multi", sel = multi ? new Set(r.v || []) : r.v;
    const right = multi ? new Set(q.answers) : null;
    return `<div class="choices">${q.choices.map((c, i) => {
      let cls = "";
      const isSel = multi ? sel.has(i) : sel === i;
      if (done) { const isRight = multi ? right.has(i) : q.answer === i; cls = isRight && isSel ? "right" : isSel ? "wrong" : isRight ? (multi ? "missed right" : "right") : ""; cls += " locked"; }
      else if (isSel) cls = "sel";
      return `<button class="choice ${cls}" data-act="choose" data-i="${i}"><span class="lt">${multi ? (done ? (cls.includes("right") ? "✓" : cls.includes("wrong") ? "✕" : LET[i]) : (isSel ? "✓" : LET[i])) : LET[i]}</span><span class="ct">${fmt(c)}</span></button>`; }).join("")}</div>`;
  }
  const cls = done ? ((respScore(q, r) || 0) >= 1 ? "right" : "wrong") : "";
  if (q.type === "short") return `<input class="inp ${cls}" id="ans" data-autofocus autocomplete="off" spellcheck="false" placeholder="Type your answer…" value="${esc(r.v ?? "")}" ${done ? "readonly" : ""}>`;
  if (q.type === "numeric") return `<div class="inrow"><input class="inp ${cls}" id="ans" data-autofocus inputmode="decimal" autocomplete="off" placeholder="Enter a number (e.g. 12.5 or 3.2e-4)" value="${esc(r.v ?? "")}" ${done ? "readonly" : ""}>${q.unit ? `<span class="unit">${esc(q.unit)}</span>` : ""}</div>`;
  if (q.type === "cipher") return `<textarea class="inp cipher ${cls}" id="ans" data-autofocus spellcheck="false" autocomplete="off" placeholder="Type the decoded ${q.freeErrors === 0 ? "keyword" : "message"}. Spaces and punctuation don't matter." ${done ? "readonly" : ""}>${esc(r.v ?? "")}</textarea>`;
  if (q.type === "free") return `<textarea class="inp" id="ans" data-autofocus placeholder="Write your answer. You'll compare it against the grading rubric after you submit." ${done ? "readonly" : ""}>${esc(r.v ?? "")}</textarea>`;
  return "";
}
function actionBtns(q, r, exam) {
  const s = S.sess, last = s.idx === s.items.length - 1;
  if (exam) return last ? `<button class="btn btn-primary" data-act="finish">Finish & see results</button>` : `<button class="btn btn-primary" data-act="next">Next →</button>`;
  if (!r.done) return `${q.type === "mc" ? "" : `<button class="btn btn-ghost btn-sm" data-act="skip">Skip</button>`}<button class="btn btn-primary" data-act="check">${q.type === "free" ? "Submit & see rubric" : "Check answer"}</button>`;
  return last ? `<button class="btn btn-primary" data-act="finish">Finish & see results</button>` : `<button class="btn btn-primary" data-act="next">Next question →</button>`;
}
function sourceLine(q) {
  const src = q.answerSource === "key" ? `<span class="pill key">✓ Official key</span>` : q.answerSource === "corrected" ? `<span class="pill warn">Corrected from key</span>` : `<span class="pill ai">Answer by Claude${q.confidence ? " · " + esc(q.confidence) + " confidence" : ""}</span>`;
  return `<div class="src">${src}<span>${esc(D.test[q.tid].title)} · Q${esc(q.num)}</span></div>`;
}
function feedback(q, r, sc) {
  const exp = q.explanation ? `<p>${fmt(q.explanation)}</p>` : "";
  if (q.type === "free") {
    const rub = r.rub || [];
    const got = q.rubric.reduce((a, x, i) => a + (rub[i] ? x.pts : 0), 0);
    return `<div class="fb info"><h4>📝 Grade yourself: check each point your answer covered</h4>
      <div class="rubric">${q.rubric.map((x, i) => `<button class="rub ${rub[i] ? "on" : ""}" data-act="rub" data-i="${i}"><span class="bx">${rub[i] ? "✓" : ""}</span><span>${fmt(x.text)}</span><span class="pt">${x.pts} pt${x.pts === 1 ? "" : "s"}</span></button>`).join("")}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px"><b>${r1(got)} / ${pts(q)} pts</b>${r.rub ? "" : `<button class="linkbtn" data-act="rubnone">I got none of these</button>`}</div>
      ${q.modelAnswer ? `<p style="margin-top:12px"><b>Model answer</b></p><div class="model">${esc(q.modelAnswer)}</div>` : ""}
      ${exp}${sourceLine(q)}</div>`;
  }
  const ok = sc >= 1, part = sc > 0 && sc < 1;
  const cls = ok ? "ok" : part ? "part" : "no";
  const head = ok ? ["🎉", ["Correct!", "Nice!", "Exactly right!", "Nailed it!"][Math.random() * 4 | 0]] : part ? ["◐", `Partially correct (${r1(sc * pts(q))}/${pts(q)} pts)`] : ["✕", blank(r.v) ? "Skipped" : "Not quite"];
  const canOverride = (q.type === "short" || q.type === "numeric" || q.type === "cipher") && !blank(r.v);
  const errLine = q.type === "cipher" && !blank(r.v) ? (() => { const e = cipherErrors(r.v, q.answer), f = q.freeErrors ?? 2;
    return `<p>${e} error${e === 1 ? "" : "s"} · ${f ? `up to ${f} allowed for full credit` : "an exact match is needed"}, then ${q.penalty ?? 100} points off per error.</p>`; })() : "";
  return `<div class="fb ${cls}"><h4>${head[0]} ${head[1]}</h4>
    ${errLine}
    ${!ok || q.type === "short" || q.type === "numeric" || q.type === "multi" || q.type === "cipher" ? `<p>${ok ? "Answer" : "Correct answer"}: <span class="ans">${esc(answerText(q))}</span></p>` : ""}
    ${exp}${sourceLine(q)}
    ${canOverride ? `<div style="margin-top:8px">${r.override != null ? `<button class="linkbtn" data-act="override" data-v="clear">Undo manual grade</button>` : ok ? `<button class="linkbtn" data-act="override" data-v="0">Actually, mark me wrong</button>` : `<button class="linkbtn" data-act="override" data-v="1">My answer means the same thing, count it as correct</button>`}</div>` : ""}
  </div>`;
}

/* ---------- results ---------- */
function viewResults() {
  const s = S.sess, t = sessTotals(s), p = pct(t.earned, t.max), T = TOPICS();
  const mins = Math.round(s.elapsed / 60);
  const prev = s.kind === "test" ? (E.attempts[s.tid] || []).filter(a => a.id !== s.aid) : [];
  const prevBest = prev.length ? Math.max(...prev.map(a => a.pct)) : null;
  const grade = p >= 90 ? ["Outstanding", "var(--good)"] : p >= 75 ? ["Great work", "var(--good)"] : p >= 55 ? ["Solid effort", "var(--mid)"] : ["Keep practicing", "var(--bad)"];
  const rf = S.rfilter || "all";
  const rows = s.items.map((k, i) => ({ k, i, q: D.qby[k], r: s.resp[k] })).filter(x => x.q).filter(x => {
    const sc = respScore(x.q, x.r);
    return rf === "all" || (rf === "wrong" && sc != null && sc < 1) || (rf === "pending" && sc == null) || (rf === "right" && sc >= 1);
  });
  const wrongN = s.items.filter(k => { const sc = respScore(D.qby[k], s.resp[k]); return sc != null && sc < 1; }).length;
  return `
  <div class="qtop"><div class="wrap"><button class="btn btn-ghost btn-sm" data-act="home">← Menu</button><div class="ttl">${esc(s.title)}<small>Results</small></div></div></div>
  <main class="wrap" style="padding-top:24px;padding-bottom:60px">
    <section class="panel res-hero">
      ${ring(p, 150)}
      <div>
        <span class="grade" style="background:color-mix(in srgb,${grade[1]} 18%,transparent);color:${grade[1]}">${grade[0]}</span>
        <div class="bigscore">${r1(t.earned)} <span class="faint" style="font-size:26px">/ ${r1(t.max)} pts</span></div>
        <p class="muted" style="margin:8px 0 0">${s.items.length} questions · ${mins} min · ${s.mode === "exam" ? "Exam" : "Practice"} mode
          ${prevBest != null ? ` · ${p > prevBest ? `<b style="color:var(--good)">New best! (+${p - prevBest}%)</b>` : `previous best ${prevBest}%`}` : s.kind === "test" ? " · first attempt" : ""}</p>
        <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
          ${wrongN ? `<button class="btn btn-primary" data-act="retrymissed">🎯 Retry ${wrongN} missed</button>` : ""}
          ${s.kind === "test" ? `<button class="btn btn-ghost" data-act="open" data-tid="${s.tid}">↻ Retake test</button>` : ""}
          <button class="btn btn-ghost" data-act="home">Back to menu</button>
        </div>
      </div>
    </section>
    ${t.pending ? `<div class="needs"><span>📝 <b>${t.pending} written answer${t.pending > 1 ? "s" : ""}</b> still need self-grading. They count as 0 until you grade them.</span><button class="btn btn-sm btn-primary" data-act="rfilter" data-f="pending">Grade them</button></div>` : ""}
    <div class="row2">
      <section class="panel"><h2>By topic</h2>
        ${Object.entries(t.topics).sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([k, [e, m]]) => { const pp = pct(e, m); return `<div class="topicrow" style="cursor:default"><div class="tl"><i>${k}</i>${esc(T[k] || k)}</div><div class="bar"><div style="width:${pp}%;background:${colorFor(pp)}"></div></div><div class="pct">${pp}%</div></div>`; }).join("")}
      </section>
      <section class="panel"><h2>Score history</h2>
        ${s.kind === "test" ? historyChart(E.attempts[s.tid] || []) : `<p class="muted">Mixed and review sessions count toward topic mastery on the home screen.</p>`}
      </section>
    </div>
    <div class="sechead"><h2>Question review</h2><div class="chips" style="margin:0">
      ${[["all", "All"], ["wrong", "Missed"], ["right", "Correct"], ["pending", "Needs grading"]].map(([f, l]) => `<button class="chip ${rf === f ? "on" : ""}" data-act="rfilter" data-f="${f}">${l}</button>`).join("")}</div></div>
    <div class="rlist">${rows.map(({ i, q, r }) => { const sc = respScore(q, r);
      const bg = sc == null ? "var(--mid)" : sc >= 1 ? "var(--good)" : sc > 0 ? "var(--mid)" : "var(--bad)";
      return `<button class="ritem" data-act="reviewq" data-i="${i}"><span class="badge" style="background:${bg}">${sc == null ? "?" : sc >= 1 ? "✓" : sc > 0 ? "½" : "✕"}</span>
        <div><div class="q"><b>${esc(s.kind === "test" ? q.num : i + 1)}.</b> ${esc(q.prompt)}</div><div class="yours">You: ${esc(yourText(q, r)).slice(0, 140)}${sc != null && sc < 1 && q.type !== "free" ? ` · <span style="color:var(--good)">Answer: ${esc(answerText(q)).slice(0, 140)}</span>` : ""}</div></div>
        <span class="sc">${sc == null ? "grade →" : r1(sc * pts(q)) + "/" + pts(q)}</span></button>`; }).join("") || `<div class="empty">Nothing here.</div>`}</div>
  </main>`;
}

/* =================== input handling =================== */
function readInput() { const i = $("#ans"); if (i && S.sess && !i.readOnly) R().v = i.value; }

document.addEventListener("click", e => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  if (el.classList.contains("overlay") && e.target !== el) return;
  if (el.closest("[disabled]")) return;
  const a = el.dataset.act, s = S.sess;
  switch (a) {
    case "reload": location.reload(); break;
    case "close": S.modal = null; S.up = null; render(); break;
    case "theme": { const d = document.documentElement; d.dataset.theme = isDark() ? "light" : "dark"; Store.d.settings.theme = d.dataset.theme; Store.save(); render(); break; }
    case "settings": S.modal = modalSettings(); render(); break;

    /* account */
    case "account": S.auth = null; S.modal = modalAccount(); render(); $("#aemail")?.focus(); break;
    case "authmode": S.auth.mode = el.dataset.m; S.auth.err = ""; render(); $(S.auth.mode === "signup" ? "#aname" : "#aemail")?.focus(); break;
    case "signout": if (confirm("Sign out? Your progress stays saved in your account.")) signOut(); break;
    case "syncnow": syncNow(); break;

    /* uploads */
    case "upopen": S.up = { ev: D?.id || chosen()[0], tournament: "", year: "", notes: "", files: [], busy: false, err: "", done: false };
      S.modal = modalUpload(); S.myUploads = undefined; render(); if (Sync.user) loadMyUploads(); break;
    case "upagain": S.up = { ...S.up, tournament: "", year: "", notes: "", files: [], done: false, err: "" }; render(); break;
    case "upadmin": S.adminFilter = "pending"; S.modal = modalUploadsAdmin(); loadAdminUploads(); break;
    case "upfilter": S.adminFilter = el.dataset.f; render(); break;
    case "upfile": { const w = window.open("about:blank", "_blank"); fileUrl(el.dataset.path).then(u => { if (w) w.location = u; else location.href = u; }).catch(err => { w?.close(); toast("Couldn't open file: " + err.message); }); break; }
    case "upstatus": { const x = S.adminUploads.find(r => r.id === el.dataset.id); const old = x.status; x.status = el.dataset.st; render();
      setUploadStatus(x.id, x.status).catch(err => { x.status = old; render(); toast("Couldn't update: " + err.message); }); break; }

    /* events */
    case "switch": if (el.dataset.ev !== D.id) switchEvent(el.dataset.ev); break;
    case "pickopen": S.pickSel = new Set(chosen()); S.view = "pick"; S.modal = null; render(); scrollTo(0, 0); break;
    case "picktoggle": { const id = el.dataset.ev; S.pickSel.has(id) ? S.pickSel.delete(id) : S.pickSel.add(id); render(); break; }
    case "pickcancel": S.view = "home"; render(); break;
    case "picksave": {
      const order = CAT.events.map(e => e.id).filter(id => S.pickSel.has(id));
      const before = Store.d.profile.current;
      Store.setEvents(order);
      if (!order.includes(before)) Store.setCurrent(order.find(id => CAT.byId[id].tests) || order[0]);
      const cur = Store.d.profile.current;
      if (D && D.id === cur) { S.view = "home"; render(); } else switchEvent(cur);
      break;
    }

    /* tests */
    case "open": S.startOpts = null; if (S.view === "results") S.view = "home"; S.modal = modalStart(D.test[el.dataset.tid]); render(); break;
    case "setmode": S.startOpts.mode = el.dataset.mode; render(); break;
    case "start": { const t = D.test[el.dataset.tid]; S.startOpts.shuffle = $("#optShuffle").checked;
      newSession({ kind: "test", tid: t.id, title: t.title, mode: S.startOpts.mode, qs: S.startOpts.shuffle ? shuffle(t.qs) : t.qs, limit: t.timeLimit || 50 }); break; }
    case "resume": { const p = liveProgress(E, el.dataset.tid); if (!p) break; p.ev ||= D.id; S.sess = p; S.modal = null; S.view = "quiz"; startTick(); render(); break; }
    case "discard": if (confirm("Discard your saved progress on this test?")) { E.progress[el.dataset.tid] = { gone: Date.now() }; Store.save(); S.modal = modalStart(D.test[el.dataset.tid]); render(); } break;
    case "drill": S.modal = modalMix(el.dataset.topic); render(); break;
    case "mixopen": S.modal = modalMix(); render(); break;
    case "mixtopic": { const k = el.dataset.topic, T = S.mixOpts.topics; T.has(k) ? T.delete(k) : T.add(k); render(); break; }
    case "mixall": Object.keys(TOPICS()).forEach(k => S.mixOpts.topics.add(k)); render(); break;
    case "mixnone": S.mixOpts.topics.clear(); render(); break;
    case "mixn": S.mixOpts.n = +el.dataset.n; render(); break;
    case "mixstart": { const o = S.mixOpts; const qs = shuffle(mixPool()).slice(0, o.n);
      const all = o.topics.size === Object.keys(TOPICS()).length;
      newSession({ kind: "mix", title: "Mixed practice · " + (all ? "All topics" : [...o.topics].sort().join(", ")), mode: o.mode, qs, limit: Math.max(5, Math.round(qs.length * 0.75)) }); break; }
    case "review": { const ks = shuffle(missedKeys()).slice(0, 40); if (!ks.length) break; newSession({ kind: "review", title: "Review · missed questions", mode: "practice", qs: ks.map(k => D.qby[k]) }); break; }
    case "flagged": { const ks = Object.keys(E.flags).filter(k => D.qby[k] && isStarred(E, k)); if (!ks.length) break; newSession({ kind: "review", title: "Starred questions", mode: "practice", qs: ks.map(k => D.qby[k]) }); break; }
    case "home": persist(); clearInterval(tick); S.view = "home"; S.modal = null; render(); scrollTo(0, 0); break;

    /* answering */
    case "choose": {
      const q = curQ(), r = R(), i = +el.dataset.i;
      if (r.done && !isExam(s)) break;
      if (q.type === "multi") { const v = new Set(r.v || []); v.has(i) ? v.delete(i) : v.add(i); r.v = [...v].sort((x, y) => x - y); render(); }
      else { r.v = i; if (isExam(s)) { persist(); render(); } else check(); }
      break;
    }
    case "check": readInput(); check(); break;
    case "skip": { const r = R(); r.v = null; r.done = true; recordQStat(curQ(), 0); streak = 0; persist(); render(); break; }
    case "next": readInput(); next(); break;
    case "prev": readInput(); go(s.idx - 1); break;
    case "goto": readInput(); go(+el.dataset.i); break;
    case "finish": readInput(); finish(false); break;
    case "flag": { const k = QKEY(curQ()); E.flags[k] = isStarred(E, k) ? -Date.now() : Date.now(); Store.save(); render(); break; }
    case "rub": case "rubnone": {
      const q = curQ(), r = R(); const had = r.rub != null && r.gradedOnce;
      r.rub ||= q.rubric.map(() => false);
      if (a === "rub") r.rub[+el.dataset.i] = !r.rub[+el.dataset.i];
      const sc = respScore(q, r);
      if (had && E.qstats[QKEY(q)]) adjustQStat(q, sc); else { recordQStat(q, sc); r.gradedOnce = true; }
      if (s.finished) saveAttempt(s);
      persist(); render(); break;
    }
    case "override": {
      const q = curQ(), r = R(); r.override = el.dataset.v === "clear" ? null : +el.dataset.v;
      adjustQStat(q, respScore(q, r));
      if (s.finished) saveAttempt(s);
      persist(); render(); break;
    }
    case "zoom": { const lb = document.createElement("div"); lb.className = "lightbox"; lb.innerHTML = `<img src="${esc(el.getAttribute("src"))}">`;
      lb.onclick = ev => { if (ev.target.tagName === "IMG" && !lb.classList.contains("big")) lb.classList.add("big"); else lb.remove(); }; document.body.appendChild(lb); break; }
    case "rfilter": S.rfilter = el.dataset.f; render(); break;
    case "reviewq": S.sess.idx = +el.dataset.i; S.view = "quiz"; render(); scrollTo(0, 0); break;
    case "retrymissed": { const ks = s.items.filter(k => { const sc = respScore(D.qby[k], s.resp[k]); return sc != null && sc < 1; });
      newSession({ kind: "review", title: "Retry missed · " + s.title, mode: "practice", qs: ks.map(k => D.qby[k]) }); break; }

    /* data */
    case "export": { const blob = new Blob([JSON.stringify(Store.d, null, 1)], { type: "application/json" }); const u = URL.createObjectURL(blob);
      const l = document.createElement("a"); l.href = u; l.download = "scioly-progress-" + new Date().toISOString().slice(0, 10) + ".json"; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); break; }
    case "import": $("#importFile").click(); break;
    case "reset": if (confirm(`Delete all saved ${D.ev.name} scores and progress? This can't be undone.`)) { Store.resetEvent(D.id); E = Store.ev(D.id); S.modal = null; render(); } break;
    case "resetall": if (confirm("Delete ALL saved scores, progress and event choices? This can't be undone.")) { Store.resetAll(); (Sync.user ? flush() : Promise.resolve()).then(() => location.reload()); } break;
  }
});

document.addEventListener("submit", e => {
  if (e.target.id === "authform") { e.preventDefault(); if (!S.auth.busy) submitAuth(); }
  if (e.target.id === "upform") { e.preventDefault(); if (!S.up.busy && S.up.files.length) doUpload(); }
});

document.addEventListener("input", e => {
  if (e.target.id === "search") { S.filter.q = e.target.value; const pos = e.target.selectionStart; render(); const i = $("#search"); i.focus(); i.setSelectionRange(pos, pos); }
  if (e.target.id === "ans" && S.sess) { R().v = e.target.value; }
  if (S.up && { upTour: 1, upYear: 1, upNotes: 1 }[e.target.id]) S.up[{ upTour: "tournament", upYear: "year", upNotes: "notes" }[e.target.id]] = e.target.value;
});
document.addEventListener("change", e => {
  if (e.target.id === "upEv") S.up.ev = e.target.value;
  if (e.target.id === "upFiles") {
    const picked = [...e.target.files], big = picked.filter(f => f.size > MAX_BYTES);
    S.up.files = picked.filter(f => f.size <= MAX_BYTES);
    S.up.err = big.length ? big.map(f => f.name).join(", ") + (big.length > 1 ? " are" : " is") + " over 50 MB and was skipped." : "";
    render();
  }
  if (e.target.id === "fsort") { S.filter.sort = e.target.value; render(); }
  if (e.target.id === "fkey") { S.filter.key = e.target.value; render(); }
  if (e.target.id === "mixUnseen") { S.mixOpts.unseen = e.target.checked; render(); }
  if (e.target.id === "mixOfficial") { S.mixOpts.officialOnly = e.target.checked; render(); }
  if (e.target.id === "mixExam") { S.mixOpts.mode = e.target.checked ? "exam" : "practice"; render(); }
  if (e.target.id === "importFile" && e.target.files[0]) {
    e.target.files[0].text().then(txt => {
      let kind;
      try { kind = Store.importBackup(JSON.parse(txt)); } catch (_) { alert("That file isn't a valid progress backup."); return; }
      toast(kind === "dynamic-planet" ? "Dynamic Planet progress imported ✓" : "Progress imported ✓");
      S.modal = null;
      const cur = Store.d.profile.current;
      if (D && D.id === cur) { E = Store.ev(cur); S.view = "home"; render(); } else switchEvent(cur);
    });
    e.target.value = "";
  }
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape") { if (document.querySelector(".lightbox")) document.querySelector(".lightbox").remove(); else if (S.modal) { S.modal = null; render(); } return; }
  if (S.view !== "quiz" || S.modal) return;
  const typing = /INPUT|TEXTAREA/.test(document.activeElement.tagName);
  const s = S.sess, q = curQ(), r = R();
  if (e.key === "Enter" && !(typing && document.activeElement.tagName === "TEXTAREA" && !e.ctrlKey && !e.metaKey)) {
    e.preventDefault(); readInput();
    if (isExam(s) || r.done) { if (s.idx === s.items.length - 1) finish(false); else next(); }
    else check();
    return;
  }
  if (typing) return;
  if (e.key === "ArrowRight") go(s.idx + 1);
  else if (e.key === "ArrowLeft") go(s.idx - 1);
  else if (e.key.toLowerCase() === "s") document.querySelector('[data-act="flag"]')?.click();
  else if (q.type === "mc" || q.type === "multi") {
    let i = -1; const k = e.key.toUpperCase();
    if (/^[1-9]$/.test(k)) i = +k - 1; else if (/^[A-Z]$/.test(k) && k !== "S") i = LET.indexOf(k);
    if (i >= 0 && i < q.choices.length) document.querySelectorAll(".choice")[i]?.click();
  }
});
window.addEventListener("beforeunload", () => { if (S.view === "quiz") { readInput(); persist(); } });

/* =================== boot =================== */
(async function boot() {
  if (Store.d.settings.theme) document.documentElement.dataset.theme = Store.d.settings.theme;
  render();
  try { CAT = await loadCatalog(); }
  catch (e) { S.view = "error"; S.error = e.message; render(); return; }
  Sync.onChange(dataChanged => {
    if (dataChanged) afterSyncedData();
    else { const b = $(".acctbtn"); if (b) b.outerHTML = accountBtn(); const l = $("#syncline"); if (l) l.innerHTML = syncLine(); }
  });
  const syncing = initSync();   // runs in the background; local progress shows right away
  const evs = chosen();
  if (!evs.length) {
    await syncing;               // a signed-in user on a fresh browser gets their events from the cloud
    S.pickSel = new Set(); S.view = "pick";
    if (chosen().length) afterSyncedData(true); else render();
    return;
  }
  switchEvent(evs.includes(Store.d.profile.current) ? Store.d.profile.current : evs[0]);
})();
