// Roadmap 055 acceptance: real data, correctly labelled axes, motion never distorts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  chartFrame,
  chartTimings,
  divergingColor,
  niceScale,
  validateChartSpec,
  PLOT,
  FPS,
} from './charts.mjs';
import { hurricaneCharts } from './specs-055.mjs';
import { parseOni } from '../../../scripts/import-oni-055.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const doc = read('docs/film/hurricanes-9min-v2g.scene.json');
const oni = read('docs/data/noaa-cpc-oni-2015-2026.json');
const charts = hurricaneCharts(doc, oni);
const N = 8 * FPS;
const FRAMES = [0, 1, 30, 66, 100, 131, 132, 200, N - 1];

const attrs = (svg, role, attr) =>
  [...svg.matchAll(new RegExp(`<[^>]*data-role="${role}"[^>]*>`, 'g'))].map((m) => {
    const a = m[0].match(new RegExp(`\\s${attr}="([^"]*)"`));
    return a ? a[1] : undefined;
  });
const texts = (svg, role) =>
  [...svg.matchAll(new RegExp(`data-role="${role}"[^>]*>([^<]*)<`, 'g'))].map((m) => m[1]);

test('dataset is the real NOAA CPC ONI table (2015 → SON 2026, public domain, hashed)', () => {
  assert.equal(oni.publisher, 'NOAA Climate Prediction Center');
  assert.match(oni.url, /^https:\/\/www\.cpc\.ncep\.noaa\.gov\//);
  assert.match(oni.rights, /public domain/);
  assert.match(oni.sourceSha256, /^[0-9a-f]{64}$/);
  assert.equal(oni.rows.length, 11 * 12 + 10);
  assert.deepEqual(oni.rows.at(-1), { season: 'SON', year: 2026, anomaly: 2.73 });
  // Parser round trip on the published line format.
  assert.deepEqual(parseOni('  SON 2026  29.44   2.73\n', 2026), [
    { season: 'SON', year: 2026, anomaly: 2.73 },
  ]);
});

test('every chart is valid and carries title, unit, reference period and source line in every frame', () => {
  for (const [name, spec] of Object.entries(charts)) {
    assert.deepEqual(validateChartSpec(spec), [], name);
    for (const f of FRAMES) {
      const svg = chartFrame(spec, f, N);
      for (const role of ['title', 'period', 'source'])
        assert.equal(texts(svg, role).length, 1, `${name} ${role} @${f}`);
      assert.match(texts(svg, 'source')[0], /^Source: \S/);
      assert.ok(svg.includes(spec.unit.replace('&', '&amp;')), `${name} unit @${f}`);
    }
  }
});

test('specs without unit, period or source are refused, and negative bars too', () => {
  for (const k of ['unit', 'period', 'source', 'title']) {
    const bad = { ...charts.bar, [k]: '' };
    assert.ok(
      validateChartSpec(bad).some((e) => e.startsWith(k)),
      k,
    );
    assert.throws(() => chartFrame(bad, 0, N), /invalid chart spec/);
  }
  const neg = {
    ...charts.bar,
    bars: [
      { label: 'a', value: 3 },
      { label: 'b', value: -1 },
    ],
  };
  assert.ok(validateChartSpec(neg).some((e) => /negative/.test(e)));
  assert.throws(() => chartTimings(3 * FPS), /too short/);
});

test('niceScale covers the data with round ticks; bars always include zero', () => {
  const s = niceScale(-0.61, 2.73, { includeZero: true });
  assert.ok(s.min <= -0.61 && s.max >= 2.73);
  assert.deepEqual(s.ticks, [-1, 0, 1, 2, 3]);
  assert.equal(niceScale(318, 359.5, { includeZero: true, ticks: 4 }).min, 0);
});

test('line: axes never rescale, revealed points never move, last point labelled with the real value', () => {
  const spec = charts.line;
  const final = chartFrame(spec, N - 1, N);
  const finalPts = attrs(final, 'series', 'points')[0].split(' ');
  assert.equal(finalPts.length, spec.points.length);
  for (const f of FRAMES) {
    const svg = chartFrame(spec, f, N);
    assert.deepEqual(texts(svg, 'ytick'), texts(final, 'ytick'), `y ticks @${f}`);
    assert.deepEqual(texts(svg, 'xtick'), texts(final, 'xtick'), `x ticks @${f}`);
    const pts = attrs(svg, 'series', 'points')[0].split(' ');
    // All but the growing tip are exactly the final positions.
    pts.slice(0, -1).forEach((p, i) => assert.equal(p, finalPts[i], `point ${i} @${f}`));
  }
  assert.deepEqual(texts(final, 'ytick'), ['−1', '0', '1', '2', '3']);
  assert.equal(texts(final, 'xtick')[0], `${spec.points[0].label}`);
  assert.equal(texts(final, 'xtick').at(-1), 'SON 2026');
  assert.match(final, /SON 2026: 2\.73 °C/);
  // y position of the last point matches the axis mapping.
  const [, y] = finalPts.at(-1).split(',').map(Number);
  assert.ok(Math.abs(y - (PLOT.y + PLOT.h * (1 - (2.73 + 1) / 4))) < 0.01);
});

test('bars: zero baseline and identical value ratios in every frame; labels are the sourced values', () => {
  const spec = charts.bar;
  assert.deepEqual(
    spec.bars.map((b) => b.value),
    [
      doc.dataRefs.find((d) => d.id === 'ace-2018').value,
      doc.dataRefs.find((d) => d.id === 'pacific-ace-2026').value,
    ],
  );
  for (const f of FRAMES.slice(1)) {
    const svg = chartFrame(spec, f, N);
    const w = attrs(svg, 'bar', 'width').map(Number);
    const x = attrs(svg, 'bar', 'x').map(Number);
    assert.deepEqual(x, [PLOT.x, PLOT.x], 'bars start at the zero baseline');
    assert.ok(Math.abs(w[0] / w[1] - 318 / 359.5) < 0.002, `ratio @${f}: ${w[0] / w[1]}`);
    assert.equal(texts(svg, 'xtick')[0], '0');
  }
  const end = chartFrame(spec, N - 1, N);
  assert.deepEqual(texts(end, 'value'), ['318', '359.5']);
  assert.ok(Math.abs(attrs(end, 'bar', 'width').map(Number)[1] - (PLOT.w * 359.5) / 400) < 0.01);
  assert.deepEqual(
    texts(chartFrame(spec, 10, N), 'value'),
    [],
    'no counting-up numbers during growth',
  );
});

test('callout: sourced value with unit and computed km/h context', () => {
  const svg = chartFrame(charts.callout, N - 1, N);
  assert.match(svg, />\+90<tspan[^>]*>kt</);
  assert.match(svg, /90 kt ≈ 167 km\/h/);
  assert.match(texts(svg, 'source')[0], /NASA Earth Observatory/);
});

test('heatmap: cells carry the data, missing seasons are marked, colour scale is fixed and symmetric', () => {
  const spec = charts.heatmap;
  const end = chartFrame(spec, N - 1, N);
  const values = attrs(end, 'cell', 'data-value')
    .filter((v) => v !== undefined)
    .map(Number);
  assert.deepEqual(
    values,
    oni.rows.map((r) => r.anomaly),
  );
  assert.equal(attrs(end, 'cell', 'data-missing').filter(Boolean).length, 2);
  assert.ok(Math.max(...values.map(Math.abs)) <= spec.limit, 'no value is colour-capped');
  for (const f of FRAMES)
    assert.deepEqual(texts(chartFrame(spec, f, N), 'legend'), texts(end, 'legend'));
  assert.deepEqual(texts(end, 'legend'), ['+3 °C', '0 °C', '−3 °C']);
  assert.notEqual(divergingColor(1, 3), divergingColor(-1, 3));
  assert.equal(divergingColor(0, 3), divergingColor(-0, 3));
  // Fill of a cell depends only on its value, not on the frame.
  const fills = (svg) => attrs(svg, 'cell', 'fill');
  assert.deepEqual(fills(chartFrame(spec, 30, N)), fills(end));
});

test('timings: build then a readable hold (≥ 2 s and ≥ 45 % of the shot)', () => {
  for (const frames of [4 * FPS, N, 20 * FPS]) {
    const t = chartTimings(frames);
    assert.ok(t.hold >= 2 * FPS && t.hold >= frames * 0.45, JSON.stringify(t));
  }
});

test('rendering is deterministic', () => {
  for (const spec of Object.values(charts))
    assert.equal(chartFrame(spec, 77, N), chartFrame(structuredClone(spec), 77, N));
});
