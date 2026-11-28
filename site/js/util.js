export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* Plain text -> HTML, turning pipe-delimited lines into tables. */
export function fmt(text) {
  if (!text) return "";
  const lines = String(text).split("\n"); let out = [], tbl = [];
  const flush = () => {
    if (!tbl.length) return;
    out.push('<table class="tx">' + tbl.map(r => "<tr>" + r.map(c => "<td>" + esc(c.trim()) + "</td>").join("") + "</tr>").join("") + "</table>");
    tbl = [];
  };
  for (const ln of lines) {
    if ((ln.match(/\|/g) || []).length >= 1 && ln.trim().length > 2 && !/^\s*[-|: ]+\s*$/.test(ln)) {
      tbl.push(ln.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|"));
    } else if (/^\s*[-|: ]+\s*$/.test(ln) && tbl.length) { /* markdown separator */ }
    else { flush(); out.push(esc(ln)); }
  }
  flush();
  return out.join("<br>").replace(/(<\/table>)<br>/g, "$1").replace(/<br>(<table)/g, "$1");
}

export const r1 = x => Math.round(x * 10) / 10;
export const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
export const fmtTime = s => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), x = s % 60; return (m >= 60 ? Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
export const fmtDate = ts => new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const colorFor = p => p >= 80 ? "var(--good)" : p >= 55 ? "var(--mid)" : "var(--bad)";
export const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const LET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const blank = v => v == null || v === "" || (Array.isArray(v) && !v.length);

export function ring(p, size = 64, label) {
  const r = size / 2 - 5, c = 2 * Math.PI * r, has = p != null;
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle class="track" cx="${size / 2}" cy="${size / 2}" r="${r}"/>
    ${has ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${colorFor(p)}" stroke-linecap="round"
      stroke-dasharray="${c * p / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>` : ""}
    <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" style="font-size:${size / 4.3}px">${label ?? (has ? p + "%" : "—")}</text></svg>`;
}

export function spark(vals, w = 110, h = 26) {
  if (vals.length < 2) return "";
  const xs = vals.map((v, i) => [i * (w - 4) / (vals.length - 1) + 2, h - 3 - (v / 100) * (h - 6)]);
  return `<svg class="spark" width="${w}" height="${h}"><polyline fill="none" stroke="var(--brand)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${xs.map(p => p.join(",")).join(" ")}"/>
    <circle cx="${xs.at(-1)[0]}" cy="${xs.at(-1)[1]}" r="3" fill="var(--brand)"/></svg>`;
}

export function historyChart(list) {
  if (!list.length) return "";
  const w = 460, h = 170, pad = 28, L = list.slice(-15);
  const x = i => pad + (L.length === 1 ? (w - 2 * pad) / 2 : i * (w - 2 * pad) / (L.length - 1)), y = v => h - pad - v / 100 * (h - 2 * pad);
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto">
    ${[0, 50, 100].map(v => `<line x1="${pad}" x2="${w - pad}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-dasharray="3 4"/><text x="${pad - 6}" y="${y(v)}" text-anchor="end" dominant-baseline="central" font-size="11" fill="var(--ink3)">${v}</text>`).join("")}
    ${L.length > 1 ? `<polyline fill="none" stroke="var(--brand)" stroke-width="2.5" stroke-linejoin="round" points="${L.map((a, i) => x(i) + "," + y(a.pct)).join(" ")}"/>` : ""}
    ${L.map((a, i) => `<circle cx="${x(i)}" cy="${y(a.pct)}" r="5" fill="${colorFor(a.pct)}" stroke="var(--card)" stroke-width="2"><title>${a.pct}% · ${fmtDate(a.date)} · ${a.mode}</title></circle><text x="${x(i)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="var(--ink3)">${fmtDate(a.date)}</text>`).join("")}
  </svg>`;
}

export function toast(msg) { const d = document.createElement("div"); d.className = "streak"; d.textContent = msg; document.body.appendChild(d); setTimeout(() => d.remove(), 1900); }

/* confetti */
let fx, cx, parts = [], raf = null;
export function burst(n) {
  fx ||= document.getElementById("fx"); cx ||= fx.getContext("2d");
  fx.width = innerWidth; fx.height = innerHeight;
  const cols = ["#12a3a0", "#0b6e8a", "#f2a541", "#3fd8b5", "#7cc6fe", "#ffffff"];
  for (let i = 0; i < n; i++) parts.push({ x: innerWidth / 2 + (Math.random() - .5) * 200, y: innerHeight * .35, vx: (Math.random() - .5) * 14, vy: -Math.random() * 13 - 4, r: Math.random() * 6 + 3, c: cols[i % cols.length], a: Math.random() * 6, life: 1 });
  if (!raf) loop();
}
function loop() {
  cx.clearRect(0, 0, fx.width, fx.height);
  parts.forEach(p => { p.vy += .35; p.x += p.vx; p.y += p.vy; p.vx *= .99; p.a += .15; p.life -= .009;
    cx.save(); cx.globalAlpha = Math.max(0, p.life); cx.translate(p.x, p.y); cx.rotate(p.a); cx.fillStyle = p.c; cx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); cx.restore(); });
  parts = parts.filter(p => p.life > 0 && p.y < fx.height + 20);
  raf = parts.length ? requestAnimationFrame(loop) : (cx.clearRect(0, 0, fx.width, fx.height), null);
}
