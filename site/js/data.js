/* Loads the event catalog and per-event question bundles (site/data/*.json, made by tools/build.py). */
export const QKEY = q => q.tid + "|" + q.id;

let catalog = null;
const cache = new Map();

export async function loadCatalog() {
  if (catalog) return catalog;
  const res = await fetch("data/events.json", { cache: "no-cache" });
  if (!res.ok) throw new Error("Could not load data/events.json");
  catalog = await res.json();
  catalog.byId = Object.fromEntries(catalog.events.map(e => [e.id, e]));
  return catalog;
}

/* Returns { ev, topics, tests, test, qby } for one event. Cached per session. */
export async function loadEvent(id) {
  if (cache.has(id)) return cache.get(id);
  const ev = catalog.byId[id];
  let raw = { tests: [] };
  if (ev && ev.tests) {
    const res = await fetch(`data/${id}.json`);
    if (!res.ok) throw new Error(`Could not load data/${id}.json`);
    raw = await res.json();
  }
  const tests = raw.tests.map(t => {
    const qs = [];
    (t.sections || []).forEach((s, si) => (s.questions || []).forEach(q => { q.si = si; q.tid = t.id; qs.push(q); }));
    t.qs = qs;
    t.maxPts = qs.reduce((a, q) => a + (+q.points || 1), 0);
    t.aiCount = qs.filter(q => q.answerSource === "claude").length;
    return t;
  });
  const qby = {};
  tests.forEach(t => t.qs.forEach(q => qby[QKEY(q)] = q));
  // topics used in the data but missing from the catalog still get a label
  const topics = { ...(ev?.topics || {}) };
  tests.forEach(t => t.qs.forEach(q => { if (q.topic && !topics[q.topic]) topics[q.topic] = "Topic " + q.topic; }));
  const D = { id, ev, topics, tests, test: Object.fromEntries(tests.map(t => [t.id, t])), qby };
  cache.set(id, D);
  return D;
}
