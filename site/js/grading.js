import { LET, blank } from "./util.js";

export const pts = q => +q.points || 1;

export function norm(s) {
  return String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[’'`]/g, "").replace(/[^a-z0-9.%\-+ ]+/g, " ").replace(/-/g, " ")
    .replace(/\b(the|a|an)\b/g, " ").replace(/\s+/g, " ").trim()
    .split(" ").map(w => w.length > 3 && /[^s]s$/.test(w) ? w.replace(/(ies)$/, "y").replace(/(ches|shes|xes|ses)$/, m => m.slice(0, -2)).replace(/([^s])s$/, "$1") : w).join(" ");
}

function lev(a, b) {
  if (a === b) return 0; const m = a.length, n = b.length; if (!m || !n) return m + n;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}

const NEG = /\b(not|no|never|non|isnt|arent|doesnt)\b/;
export function matchShort(input, accept) {
  const a = norm(input); if (!a) return false;
  for (const acc of accept) {
    const b = norm(acc); if (!b) continue;
    if (a === b) return true;
    const tol = b.length >= 12 ? 2 : b.length >= 5 ? 1 : 0;
    if (lev(a, b) <= tol) return true;
    // accepted phrase contained in a slightly longer answer ("an oxbow lake" vs "oxbow")
    const aw = a.split(" "), bw = b.split(" ");
    if (b.length >= 4 && (" " + a + " ").includes(" " + b + " ") && aw.length <= bw.length + 2 && !NEG.test(a) === !NEG.test(b)) return true;
    // same words, different order
    if (aw.length > 1 && aw.length === bw.length && aw.slice().sort().join(" ") === bw.slice().sort().join(" ")) return true;
  }
  return false;
}

/* Codebusters: compare letters only (case, spaces, punctuation and accents ignored; Ñ kept for xenocrypts). */
const cipherLetters = s => String(s ?? "").toUpperCase().replace(/Ñ/g, "\u0001").normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").replace(/\u0001/g, "Ñ").replace(/[^A-ZÑ]/g, "");
export function cipherErrors(input, answer) { return lev(cipherLetters(input), cipherLetters(answer)); }
/* Official scoring: `freeErrors` errors allowed (2 for plaintext, 0 for keywords), then `penalty` points off per error. */
export function cipherScore(q, v) {
  const e = cipherErrors(v, q.answer), free = q.freeErrors ?? 2, pen = q.penalty ?? 100, P = pts(q);
  return Math.max(0, P - pen * Math.max(0, e - free)) / P;
}

export function parseNum(s) {
  s = String(s ?? "").trim().replace(/,/g, "").replace(/\s+/g, "").replace(/[−–]/g, "-");
  let m = s.match(/^([-+]?\d*\.?\d+)(?:[x×*]10\^?([-+]?\d+))?/i);
  if (m) { let v = parseFloat(m[1]); if (m[2] != null) v *= Math.pow(10, +m[2]); return v; }
  m = s.match(/^[-+]?\d*\.?\d+e[-+]?\d+/i); if (m) return parseFloat(m[0]);
  return NaN;
}

/* fraction 0..1, or null when it needs self-grading */
export function autoGrade(q, v) {
  if (blank(v)) return 0;
  switch (q.type) {
    case "mc": return v === q.answer ? 1 : 0;
    case "multi": {
      const set = new Set(q.answers); let hit = 0, bad = 0;
      v.forEach(i => set.has(i) ? hit++ : bad++);
      return Math.max(0, (hit - bad) / set.size);
    }
    case "short": return matchShort(v, q.accept) ? 1 : 0;
    case "numeric": { const x = parseNum(v); return isFinite(x) && Math.abs(x - q.value) <= (q.tol || Math.abs(q.value) * 0.02) + 1e-12 ? 1 : 0; }
    case "free": return null;
    case "cipher": return cipherScore(q, v);
  }
  return 0;
}

export function respScore(q, r) {
  if (!r || !r.done) return null;
  if (r.override != null) return r.override;
  if (q.type === "free") { if (!r.rub) return null; return Math.min(1, q.rubric.reduce((a, x, i) => a + (r.rub[i] ? x.pts : 0), 0) / pts(q)); }
  return autoGrade(q, r.v);
}

export function answerText(q) {
  switch (q.type) {
    case "mc": return LET[q.answer] + ". " + q.choices[q.answer];
    case "multi": return q.answers.map(i => LET[i] + ". " + q.choices[i]).join("; ");
    case "short": return q.accept[0] + (q.accept.length > 1 ? "  (also accepted: " + q.accept.slice(1).join(", ") + ")" : "");
    case "numeric": return q.value + (q.unit ? " " + q.unit : "") + "  (±" + q.tol + ")";
    case "free": return q.modelAnswer || "";
    case "cipher": return q.answer;
  }
}

export function yourText(q, r) {
  if (!r || blank(r.v)) return "No answer";
  if (q.type === "mc") return LET[r.v] + ". " + q.choices[r.v];
  if (q.type === "multi") return r.v.slice().sort().map(i => LET[i]).join(", ");
  return String(r.v);
}
