/* Tiny dependency-free SVG charts (fast, themeable, print-safe). ASCII-only source. */
const COL = { Occupied: "#4682B4", Empty: "#C8C8BE", "Needs Review": "#F0A202", "Cannot Determine": "#7B4FA3" };
const STATES = ["Occupied", "Empty", "Needs Review", "Cannot Determine"];

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function fmt(n, d = 0) { return n == null || isNaN(n) ? null : Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }); }
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
function svg(w, h, body, label) { return `<div class="chartbox" style="--cw:${w}px"><svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label || "")}">${body}</svg></div>`; }

function axisY(max, w, top, h, left, unit) {
  let s = "";
  for (let i = 0; i <= 4; i++) {
    const y = top + h - (h * i) / 4, v = (max * i) / 4;
    s += `<line x1="${left}" x2="${w - 8}" y1="${y}" y2="${y}" stroke="currentColor" stroke-opacity=".12"/><text x="${left - 6}" y="${y + 4}" font-size="11" text-anchor="end">${fmt(v, Number.isInteger(v) ? 0 : 1)}${unit || ""}</text>`;
  }
  return s;
}

/* simple vertical bars: labels[], values[] (null = not available) */
function barsSimple(labels, values, o = {}) {
  const W = 560, H = 240, L = 48, T = 12, B = 34, pw = W - L - 8, ph = H - T - B;
  const max = niceMax(Math.max(0, ...values.filter(v => v != null)));
  const bw = pw / labels.length;
  let s = axisY(max, W, T, ph, L, o.unit);
  labels.forEach((lb, i) => {
    const v = values[i];
    const x = L + i * bw + bw * 0.15;
    if (v != null) {
      const bh = (Math.max(0, v) / max) * ph;
      s += `<rect x="${x}" y="${T + ph - bh}" width="${bw * 0.7}" height="${bh}" rx="3" fill="${o.color || "#7B8FA3"}"><title>${esc(lb)}: ${fmt(v, o.dec || 0)}</title></rect>`;
    }
    if (labels.length <= 14 || i % Math.ceil(labels.length / 14) === 0) s += `<text x="${x + bw * 0.35}" y="${H - 14}" font-size="11" text-anchor="middle">${esc(lb)}</text>`;
  });
  return svg(W, H, s, o.label);
}

/* stacked bars per table. rows: [{label, values:{state:number}}] */
function barsStacked(rows, o = {}) {
  const W = 560, H = 280, L = 48, T = 12, B = 34, pw = W - L - 8, ph = H - T - B;
  const tot = rows.map(r => STATES.reduce((a, k) => a + (r.values[k] || 0), 0));
  const max = niceMax(Math.max(...tot, 0));
  const bw = pw / rows.length;
  let s = axisY(max, W, T, ph, L, "");
  rows.forEach((r, i) => {
    let y = T + ph;
    const x = L + i * bw + bw * 0.15;
    STATES.forEach(k => {
      const v = r.values[k] || 0;
      if (!v) return;
      const bh = (v / max) * ph;
      y -= bh;
      s += `<rect x="${x}" y="${y}" width="${bw * 0.7}" height="${bh}" fill="${COL[k]}"><title>${esc(r.label)} - ${esc((o.stateName || (a => a))(k))}: ${fmt(v, 1)}</title></rect>`;
    });
    s += `<text x="${x + bw * 0.35}" y="${H - 14}" font-size="11" text-anchor="middle">${esc(r.label)}</text>`;
  });
  return svg(W, H, s, o.label);
}

/* time line (area). xs numeric (seconds or minutes), ys numeric. o.xlabel(x) formats ticks */
function lineArea(xs, ys, o = {}) {
  const W = 560, H = 240, L = 48, T = 12, B = 34, pw = W - L - 12, ph = H - T - B;
  if (!xs.length) return "";
  const xmax = Math.max(...xs) || 1, xmin = Math.min(...xs);
  const max = o.max || niceMax(Math.max(...ys, 0.0001));
  const X = x => L + ((x - xmin) / ((xmax - xmin) || 1)) * pw, Y = y => T + ph - (y / max) * ph;
  let s = axisY(max, W, T, ph, L, "");
  const pts = xs.map((x, i) => `${X(x).toFixed(1)},${Y(ys[i]).toFixed(1)}`);
  s += `<polygon points="${X(xs[0])},${T + ph} ${pts.join(" ")} ${X(xs[xs.length - 1])},${T + ph}" fill="${o.color || "#4682B4"}" fill-opacity=".25"/>`;
  s += `<polyline points="${pts.join(" ")}" fill="none" stroke="${o.color || "#4682B4"}" stroke-width="2"/>`;
  for (let i = 0; i <= 4; i++) { const x = xmin + ((xmax - xmin) * i) / 4; s += `<text x="${X(x)}" y="${H - 14}" font-size="11" text-anchor="middle">${esc(o.xlabel ? o.xlabel(x) : fmt(x, 0))}</text>`; }
  return svg(W, H, s, o.label);
}

/* gantt of states. rows:[{label, segs:[{s,e,state}]}]; total = x range end */
function gantt(rows, total, o = {}) {
  const W = 700, L = 70, T = 8, rh = 22, H = T + rows.length * rh + 30, pw = W - L - 10;
  let s = "";
  rows.forEach((r, i) => {
    const y = T + i * rh;
    s += `<text x="${L - 8}" y="${y + 15}" font-size="11" text-anchor="end">${esc(r.label)}</text><rect x="${L}" y="${y + 2}" width="${pw}" height="${rh - 6}" fill="currentColor" fill-opacity=".05"/>`;
    r.segs.forEach(g => {
      const x = L + (g.s / total) * pw, w = Math.max(1.5, ((g.e - g.s) / total) * pw);
      s += `<rect x="${x}" y="${y + 2}" width="${w}" height="${rh - 6}" fill="${COL[g.state] || "#999"}"><title>${esc(r.label)} ${esc((o.stateName || (a => a))(g.state))} ${fmt(g.s, 1)}-${fmt(g.e, 1)}</title></rect>`;
    });
  });
  for (let i = 0; i <= 5; i++) { const x = L + (pw * i) / 5; s += `<text x="${x}" y="${H - 10}" font-size="11" text-anchor="middle">${esc(o.xlabel ? o.xlabel((total * i) / 5) : fmt((total * i) / 5, 1))}</text>`; }
  return svg(W, H, s, o.label);
}

/* heat strip: rows [{label, vals:[0..1]}], one cell per time bin */
function heat(rows, o = {}) {
  const W = 700, L = 70, T = 8, rh = 20, H = T + rows.length * rh + 6, pw = W - L - 10;
  let s = "";
  rows.forEach((r, i) => {
    const y = T + i * rh, n = r.vals.length || 1, cw = pw / n;
    s += `<text x="${L - 8}" y="${y + 14}" font-size="11" text-anchor="end">${esc(r.label)}</text>`;
    r.vals.forEach((v, j) => { s += `<rect x="${L + j * cw}" y="${y + 1}" width="${cw + 0.4}" height="${rh - 3}" fill="#4682B4" fill-opacity="${(0.08 + 0.92 * v).toFixed(2)}"/>`; });
  });
  return svg(W, H, s, o.label);
}

/* two-series bars (grouped) for comparisons; series:[{name,color,values}] */
function barsGrouped(labels, series, o = {}) {
  const W = 560, H = 250, L = 48, T = 12, B = 34, pw = W - L - 8, ph = H - T - B;
  const max = niceMax(Math.max(0.0001, ...series.flatMap(s => s.values.filter(v => v != null))));
  const bw = pw / labels.length;
  let s = axisY(max, W, T, ph, L, "");
  labels.forEach((lb, i) => {
    series.forEach((se, k) => {
      const v = se.values[i];
      if (v == null) return;
      const w = (bw * 0.8) / series.length, x = L + i * bw + bw * 0.1 + k * w, bh = (v / max) * ph;
      s += `<rect x="${x}" y="${T + ph - bh}" width="${w}" height="${bh}" fill="${se.color}"><title>${esc(se.name)} ${esc(lb)}: ${fmt(v, 1)}</title></rect>`;
    });
    s += `<text x="${L + i * bw + bw / 2}" y="${H - 14}" font-size="11" text-anchor="middle">${esc(lb)}</text>`;
  });
  return svg(W, H, s, o.label);
}
