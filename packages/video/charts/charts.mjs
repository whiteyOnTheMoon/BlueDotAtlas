// Roadmap 055: animated science charts as deterministic 1920×1080 SVG frames.
//
// Four chart kinds: line, bar (comparison), callout (one measured value) and
// heatmap. Every chart must carry a title, a unit, a reference period and a
// source line; `validateChartSpec` refuses a spec without them.
//
// Honesty rules ("Bewegung verzerrt die Aussage nicht"):
//  - Scales and axes are computed once from the FULL data and drawn from frame 0;
//    animation never rescales, so a value's position is the same in every frame.
//  - Bars start at a zero baseline and all grow with the same easing, so the ratio
//    between any two bars equals the ratio of their values in every frame.
//  - Lines are revealed left to right (time order); a revealed point never moves.
//  - Value labels are the final values (faded in), never counting-up numbers.
//  - Heatmap colours use one fixed, symmetric diverging scale with a legend.

export const W = 1920;
export const H = 1080;
export const FPS = 30;
export const CHART_KINDS = ['line', 'bar', 'callout', 'heatmap'];

const FONT = 'DejaVu Sans';
const C = {
  bgTop: '#071522',
  bgBottom: '#0e2942',
  brand: '#37d6c4',
  text: '#f2f9ff',
  muted: '#9fdff0',
  axis: '#5d7d99',
  grid: '#1d3d5a',
  series: '#ffc178',
  highlight: '#ff7a59',
  empty: '#132f49',
};
// Plot frame shared by line/bar/heatmap (safe area 5 % / 5 %, title above, source below).
export const PLOT = { x: 260, y: 250, w: 1400, h: 600 };

const r2 = (v) => Math.round(v * 100) / 100;
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const clamp01 = (v) => Math.min(1, Math.max(0, v));
/** Ease-out cubic; the same curve for every element that grows together. */
export const ease = (p) => 1 - (1 - clamp01(p)) ** 3;

/**
 * Timing of a chart shot: build phase, then a hold so the result stays readable.
 * Build ≤ 55 % of the shot, label fade 12 frames, hold ≥ 45 % (at least 2 s).
 */
export function chartTimings(frames) {
  if (!Number.isInteger(frames) || frames < 4 * FPS)
    throw new Error(`chart shot too short: ${frames} frames (min ${4 * FPS})`);
  const build = Math.min(Math.round(frames * 0.55), frames - 2 * FPS);
  return { frames, build, labelFade: 12, hold: frames - build };
}
const progress = (frame, t) => clamp01(frame / Math.max(1, t.build));
const labelAlpha = (frame, t) => r2(clamp01((frame - t.build + t.labelFade) / t.labelFade));

/** Round tick step (1/2/2.5/5 × 10^n) and a domain that contains all values. */
export function niceScale(min, max, { includeZero = false, ticks = 5 } = {}) {
  if (!Number.isFinite(min) || !Number.isFinite(max))
    throw new Error('niceScale needs finite values');
  let lo = includeZero ? Math.min(0, min) : min;
  let hi = includeZero ? Math.max(0, max) : max;
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const raw = (hi - lo) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const d0 = Math.floor(lo / step + 1e-9) * step;
  const d1 = Math.ceil(hi / step - 1e-9) * step;
  const out = [];
  for (let v = d0; v <= d1 + step / 2; v += step) out.push(Number(v.toFixed(10)));
  return { min: d0, max: d1, step, ticks: out };
}

const decimalsOf = (step) => (Number.isInteger(step) ? 0 : String(step).split('.')[1].length);
export const fmt = (v, decimals) => {
  const s = v.toFixed(decimals);
  return s === `-${(0).toFixed(decimals)}` ? (0).toFixed(decimals) : s.replace('-', '−');
};

/** Returns human-readable problems; an empty list means the spec may be rendered. */
export function validateChartSpec(spec) {
  const e = [];
  if (!CHART_KINDS.includes(spec?.kind)) return [`kind must be one of ${CHART_KINDS.join(', ')}`];
  for (const k of ['title', 'unit', 'period', 'source']) {
    if (typeof spec[k] !== 'string' || !spec[k].trim())
      e.push(`${k} is required (title, unit, reference period and source line on every chart)`);
  }
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (spec.kind === 'line') {
    if (!Array.isArray(spec.points) || spec.points.length < 2)
      e.push('line chart needs ≥ 2 points');
    else {
      spec.points.forEach((p, i) => {
        if (!num(p.y) || typeof p.label !== 'string')
          e.push(`points[${i}] needs a label and a finite y`);
      });
      if (spec.xLabel === undefined) e.push('line chart needs an xLabel (axis title)');
    }
  }
  if (spec.kind === 'bar') {
    if (!Array.isArray(spec.bars) || spec.bars.length < 2)
      e.push('bar chart needs ≥ 2 bars to compare');
    else
      spec.bars.forEach((b, i) => {
        if (!num(b.value) || typeof b.label !== 'string')
          e.push(`bars[${i}] needs a label and a finite value`);
        else if (b.value < 0) e.push(`bars[${i}] is negative; use a line chart for signed values`);
      });
  }
  if (spec.kind === 'callout') {
    if (!num(spec.value)) e.push('callout needs a finite value');
    if (typeof spec.label !== 'string' || !spec.label.trim()) e.push('callout needs a label');
  }
  if (spec.kind === 'heatmap') {
    const { rows, cols, cells } = spec;
    if (!Array.isArray(rows) || !Array.isArray(cols) || !rows.length || !cols.length)
      e.push('heatmap needs rows and cols');
    else if (
      !Array.isArray(cells) ||
      cells.length !== rows.length ||
      cells.some((r) => r.length !== cols.length)
    )
      e.push('heatmap cells must be rows × cols (use null for missing values)');
    else if (cells.flat().some((v) => v !== null && !num(v)))
      e.push('heatmap cells must be finite numbers or null');
  }
  return e;
}

function frameSvg(spec, body) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${C.bgTop}"/><stop offset="1" stop-color="${C.bgBottom}"/></linearGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>` +
    `<text x="${PLOT.x}" y="120" font-size="28" fill="${C.brand}" font-family="${FONT}" letter-spacing="2">BLUEDOTATLAS / DATA</text>` +
    `<text x="${PLOT.x}" y="176" font-size="46" font-weight="bold" fill="${C.text}" font-family="${FONT}" data-role="title">${esc(spec.title)}</text>` +
    body +
    `<text x="${PLOT.x}" y="972" font-size="26" fill="${C.muted}" font-family="${FONT}" data-role="period">${esc(spec.period)}</text>` +
    `<text x="${PLOT.x}" y="1012" font-size="24" fill="${C.axis}" font-family="${FONT}" data-role="source">Source: ${esc(spec.source)}</text>` +
    `</svg>`
  );
}

/** Line chart; y axis from the full data (zero line drawn when inside the domain). */
export function lineChart(spec, frame, frames) {
  const t = chartTimings(frames);
  const ys = spec.points.map((p) => p.y);
  const s = niceScale(Math.min(...ys), Math.max(...ys), { includeZero: spec.includeZero ?? false });
  const dec = decimalsOf(s.step);
  const n = spec.points.length;
  const X = (i) => PLOT.x + (PLOT.w * i) / (n - 1);
  const Y = (v) => PLOT.y + PLOT.h * (1 - (v - s.min) / (s.max - s.min));
  let body = '';
  for (const v of s.ticks) {
    const y = r2(Y(v));
    body +=
      `<line x1="${PLOT.x}" y1="${y}" x2="${PLOT.x + PLOT.w}" y2="${y}" stroke="${v === 0 ? C.axis : C.grid}" stroke-width="${v === 0 ? 3 : 1.5}"/>` +
      `<text x="${PLOT.x - 18}" y="${r2(y + 10)}" font-size="28" fill="${C.muted}" font-family="${FONT}" text-anchor="end" data-role="ytick" data-value="${v}">${fmt(v, dec)}</text>`;
  }
  body += `<text x="${PLOT.x - 18}" y="${PLOT.y - 44}" font-size="28" fill="${C.muted}" font-family="${FONT}" text-anchor="end" data-role="yunit">${esc(spec.unit)}</text>`;
  const every = Math.max(1, Math.ceil(n / 8));
  spec.points.forEach((p, i) => {
    // Regular ticks plus the last point; drop a regular tick too close to the last.
    if (i !== n - 1 && (i % every || n - 1 - i < every * 0.75)) return;
    body += `<text x="${r2(X(i))}" y="${PLOT.y + PLOT.h + 44}" font-size="26" fill="${C.muted}" font-family="${FONT}" text-anchor="middle" data-role="xtick">${esc(p.label)}</text>`;
  });
  body += `<text x="${PLOT.x + PLOT.w}" y="${PLOT.y + PLOT.h + 90}" font-size="26" fill="${C.axis}" font-family="${FONT}" text-anchor="end" data-role="xlabel">${esc(spec.xLabel)}</text>`;
  // Reveal: k points fully drawn plus an interpolated segment towards the next one.
  const reveal = ease(progress(frame, t)) * (n - 1);
  const k = Math.floor(reveal);
  const pts = spec.points.slice(0, k + 1).map((p, i) => [r2(X(i)), r2(Y(p.y))]);
  if (k < n - 1 && reveal > k) {
    const f = reveal - k;
    const a = spec.points[k].y;
    const b = spec.points[k + 1].y;
    pts.push([r2(X(k) + (X(k + 1) - X(k)) * f), r2(Y(a + (b - a) * f))]);
  }
  body += `<polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${C.series}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" data-role="series"/>`;
  const last = spec.points[n - 1];
  const a = labelAlpha(frame, t);
  if (spec.highlightLast !== false && a > 0) {
    const x = r2(X(n - 1));
    const y = r2(Y(last.y));
    body +=
      `<g opacity="${a}" data-role="endlabel"><circle cx="${x}" cy="${y}" r="12" fill="${C.highlight}"/>` +
      `<text x="${x - 24}" y="${r2(y - 28)}" font-size="40" font-weight="bold" fill="${C.text}" font-family="${FONT}" text-anchor="end">${esc(`${last.label}: ${fmt(last.y, Math.max(dec, decimalsOf(last.y)))} ${spec.unit}`)}</text></g>`;
  }
  return frameSvg(spec, body);
}

/** Horizontal comparison bars from a zero baseline; one shared scale. */
export function barChart(spec, frame, frames) {
  const t = chartTimings(frames);
  const s = niceScale(0, Math.max(...spec.bars.map((b) => b.value)), {
    includeZero: true,
    ticks: 4,
  });
  const dec = decimalsOf(s.step);
  const X = (v) => PLOT.x + (PLOT.w * v) / s.max;
  const g = ease(progress(frame, t));
  const rowH = PLOT.h / spec.bars.length;
  let body = '';
  for (const v of s.ticks) {
    const x = r2(X(v));
    body +=
      `<line x1="${x}" y1="${PLOT.y}" x2="${x}" y2="${PLOT.y + PLOT.h}" stroke="${v === 0 ? C.axis : C.grid}" stroke-width="${v === 0 ? 3 : 1.5}"/>` +
      `<text x="${x}" y="${PLOT.y + PLOT.h + 44}" font-size="28" fill="${C.muted}" font-family="${FONT}" text-anchor="middle" data-role="xtick" data-value="${v}">${fmt(v, dec)}</text>`;
  }
  body += `<text x="${PLOT.x + PLOT.w}" y="${PLOT.y + PLOT.h + 90}" font-size="26" fill="${C.axis}" font-family="${FONT}" text-anchor="end" data-role="xlabel">${esc(spec.unit)}</text>`;
  const a = labelAlpha(frame, t);
  spec.bars.forEach((b, i) => {
    const y = r2(PLOT.y + i * rowH + rowH / 2 - 8);
    const w = r2((X(b.value) - PLOT.x) * g);
    body +=
      `<text x="${PLOT.x}" y="${r2(y - 12)}" font-size="32" fill="${C.text}" font-family="${FONT}" data-role="barlabel">${esc(b.label)}</text>` +
      `<rect x="${PLOT.x}" y="${y}" width="${w}" height="64" fill="${b.highlight ? C.highlight : C.series}" data-role="bar" data-value="${b.value}"/>` +
      (a > 0
        ? `<text x="${r2(X(b.value) + 18)}" y="${r2(y + 48)}" font-size="44" font-weight="bold" fill="${C.text}" font-family="${FONT}" opacity="${a}" data-role="value">${esc(fmt(b.value, decimalsOf(b.value)))}</text>`
        : '');
  });
  return frameSvg(spec, body);
}

/** One measured value, large, with label and context; fades and settles (no counting). */
export function callout(spec, frame, frames) {
  const t = chartTimings(frames);
  const p = ease(progress(frame, t));
  const dy = r2((1 - p) * 30);
  const sign = spec.signed && spec.value > 0 ? '+' : '';
  const body =
    `<g opacity="${r2(p)}" transform="translate(0 ${dy})">` +
    `<text x="${W / 2}" y="560" font-size="220" font-weight="bold" fill="${C.series}" font-family="${FONT}" text-anchor="middle" data-role="value">${esc(sign + fmt(spec.value, decimalsOf(spec.value)))}<tspan font-size="110" fill="${C.text}" dx="20">${esc(spec.unit)}</tspan></text>` +
    `<text x="${W / 2}" y="680" font-size="48" fill="${C.text}" font-family="${FONT}" text-anchor="middle" data-role="label">${esc(spec.label)}</text>` +
    (spec.context
      ? `<text x="${W / 2}" y="750" font-size="34" fill="${C.muted}" font-family="${FONT}" text-anchor="middle" opacity="${labelAlpha(frame, t)}" data-role="context">${esc(spec.context)}</text>`
      : '') +
    `</g>`;
  return frameSvg(spec, body);
}

/** Symmetric diverging colour: blue (−) → neutral → orange/red (+). */
export function divergingColor(v, limit) {
  const x = Math.max(-1, Math.min(1, v / limit));
  const mix = (a, b, f) => a.map((c, i) => Math.round(c + (b[i] - c) * f));
  const mid = [36, 58, 80];
  const rgb = x < 0 ? mix(mid, [64, 140, 255], -x) : mix(mid, [255, 110, 64], x);
  return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** Heatmap rows × cols; rows appear top to bottom, colours from a fixed scale. */
export function heatmap(spec, frame, frames) {
  const t = chartTimings(frames);
  const vals = spec.cells.flat().filter((v) => v !== null);
  const limit = spec.limit ?? niceScale(0, Math.max(...vals.map(Math.abs)), { ticks: 2 }).max;
  const nr = spec.rows.length;
  const nc = spec.cols.length;
  const legendW = 220;
  const cw = (PLOT.w - legendW) / nc;
  const ch = PLOT.h / nr;
  const shown = ease(progress(frame, t)) * nr;
  let body = '';
  spec.cols.forEach((c, j) => {
    body += `<text x="${r2(PLOT.x + cw * (j + 0.5))}" y="${PLOT.y - 14}" font-size="22" fill="${C.muted}" font-family="${FONT}" text-anchor="middle" data-role="xtick">${esc(c)}</text>`;
  });
  spec.rows.forEach((r, i) => {
    const y = r2(PLOT.y + ch * i);
    const op = r2(clamp01(shown - i));
    body += `<text x="${PLOT.x - 16}" y="${r2(y + ch / 2 + 9)}" font-size="24" fill="${C.muted}" font-family="${FONT}" text-anchor="end" data-role="ytick">${esc(r)}</text>`;
    spec.cols.forEach((_, j) => {
      const v = spec.cells[i][j];
      const fill = v === null ? C.empty : divergingColor(v, limit);
      body += `<rect x="${r2(PLOT.x + cw * j + 1)}" y="${r2(y + 1)}" width="${r2(cw - 2)}" height="${r2(ch - 2)}" fill="${fill}" opacity="${v === null ? 1 : op}" data-role="cell"${v === null ? ' data-missing="1"' : ` data-value="${v}"`}/>`;
      if (v === null)
        body += `<text x="${r2(PLOT.x + cw * (j + 0.5))}" y="${r2(y + ch / 2 + 8)}" font-size="22" fill="${C.axis}" font-family="${FONT}" text-anchor="middle">n/a</text>`;
    });
  });
  // Legend: fixed from frame 0 so the colour meaning never changes.
  const lx = PLOT.x + PLOT.w - legendW + 70;
  const steps = 10;
  for (let k = 0; k < steps; k++) {
    const v = limit - ((k + 0.5) * 2 * limit) / steps;
    body += `<rect x="${lx}" y="${r2(PLOT.y + (PLOT.h * k) / steps)}" width="40" height="${r2(PLOT.h / steps)}" fill="${divergingColor(v, limit)}"/>`;
  }
  const ldec = decimalsOf(limit);
  for (const [v, y] of [
    [limit, PLOT.y + 10],
    [0, PLOT.y + PLOT.h / 2 + 10],
    [-limit, PLOT.y + PLOT.h + 10],
  ])
    body += `<text x="${lx + 56}" y="${r2(y)}" font-size="26" fill="${C.muted}" font-family="${FONT}" data-role="legend" data-value="${v}">${v > 0 ? '+' : ''}${fmt(v, ldec)} ${esc(spec.unit)}</text>`;
  if (vals.some((v) => Math.abs(v) > limit))
    body += `<text x="${lx}" y="${PLOT.y + PLOT.h + 44}" font-size="22" fill="${C.axis}" font-family="${FONT}">colour capped at ±${fmt(limit, ldec)}</text>`;
  return frameSvg(spec, body);
}

const RENDERERS = { line: lineChart, bar: barChart, callout, heatmap };

/** Validates and renders one frame of any chart kind. */
export function chartFrame(spec, frame, frames) {
  const errors = validateChartSpec(spec);
  if (errors.length)
    throw new Error(`invalid chart spec "${spec?.title ?? '?'}": ${errors.join('; ')}`);
  return RENDERERS[spec.kind](spec, frame, frames);
}
