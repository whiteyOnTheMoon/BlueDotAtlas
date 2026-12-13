// Roadmap 121: three long-form pilots through the M09 pipeline (see docs/quality/script-pilot.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factCheckScript } from '../../packages/core/dist/fact-check.js';
import { briefOf, outlineOf, runPilot, topics } from './pipeline.mjs';

const results = Object.fromEntries(Object.entries(topics).map(([k, t]) => [k, runPilot(t)]));

test('121: every pilot outline and script passes the checks without open issues', () => {
  for (const [name, r] of Object.entries(results)) {
    assert.equal(r.outlineCheck.ok, true, name + ' outline');
    assert.equal(r.facts.ok, true, name + ' fact check: ' + JSON.stringify(r.facts.findings));
    assert.equal(r.visuals.findings.filter((f) => f.severity === 'issue').length, 0, name + ' visuals');
    assert.ok(!r.script.sections.flatMap((s) => s.segments).some((g) => g.visualIntent?.kind === 'text_card'), name + ' no text cards');
  }
});

test('121: length follows the material — long form, short form, rejected as long form', () => {
  assert.equal(results.polo.duration.format, 'long_form');
  assert.ok(results.polo.duration.totalSeconds >= 480 && results.polo.duration.totalSeconds <= 600);
  assert.equal(results.enso.duration.format, 'short_form');
  assert.equal(results['dead-zone'].duration.format, 'too_short');
  for (const r of Object.values(results)) assert.deepEqual(r.duration.unusedMaterial, [], 'all reviewed claims are used, nothing to pad with');
});

test('121: deliberate errors in the real long-form text are caught', () => {
  const t = topics.polo;
  const brief = briefOf(t);
  const outline = outlineOf(t, brief);
  const script = structuredClone(results.polo.script);
  const seg = (id) => script.sections.flatMap((s) => s.segments).find((g) => g.id === id);
  seg('g-event-5').text = seg('g-event-5').text.replace('three hundred fifty-nine', 'three hundred ninety-five');
  seg('g-science-2').text = seg('g-science-2').text.replace('thirty-two degrees Celsius', 'thirty-two degrees Fahrenheit');
  seg('g-event-6').sourceRefs = []; // Atlantic numbers without their claim
  const r = factCheckScript(script, brief, outline, []);
  const codes = r.findings.filter((f) => f.severity === 'issue').map((f) => f.segmentId + ':' + f.code);
  assert.ok(codes.includes('g-event-5:unsupported_number'), codes.join());
  assert.ok(codes.includes('g-science-2:unit_mismatch'), codes.join());
  assert.ok(codes.includes('g-event-6:unsourced_fact'), codes.join());
});

test('121: "is not explained" marks an open question (hedge found by the pilot)', () => {
  const seg = results['dead-zone'].script.sections.find((s) => s.key === 'consequences').segments[0];
  assert.match(seg.text, /not explained/);
  assert.equal(results['dead-zone'].narration.ok, true);
});
