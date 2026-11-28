/* Local progress store.
 *
 * Shape (localStorage "scioly-c-v1"):
 *   { v: 1,
 *     settings: { theme },
 *     profile:  { events: [eventId...], current: eventId, t },
 *     ev: { [eventId]: { attempts: {testId|__mix|__review: [...]}, progress: {testId: session},
 *                        qstats: {"tid|qid": {n,sum,last,t}}, flags: {"tid|qid": ts} } } }
 *
 * Every write goes through save(), which also tells listeners (Phase 2 hooks cloud sync in here).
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
  setCurrent(id) { this.d.profile.current = id; this.d.profile.t = Date.now(); this.save(); },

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

  resetEvent(id) { delete this.d.ev[id]; this.save(); },
};

/* Union attempts by id; newest wins for qstats/progress; flags are unioned. */
export function mergeBucket(into, from) {
  for (const [k, list] of Object.entries(from.attempts || {})) {
    const cur = into.attempts[k] ||= [];
    const ids = new Set(cur.map(a => a.id));
    list.forEach(a => { if (!ids.has(a.id)) cur.push(a); });
    cur.sort((a, b) => a.date - b.date);
  }
  for (const [k, st] of Object.entries(from.qstats || {})) {
    const cur = into.qstats[k];
    if (!cur || (st.t || 0) > (cur.t || 0)) into.qstats[k] = st;
  }
  for (const [k, s] of Object.entries(from.progress || {})) {
    const cur = into.progress[k];
    if (!cur || (s.saved || s.start || 0) > (cur.saved || cur.start || 0)) into.progress[k] = s;
  }
  Object.assign(into.flags, from.flags || {});
}
