// Roadmap 117: run time from narration, calibrated on the accepted 10-minute film (063 v2g).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { segmentSeconds, validateScriptDocument } from '../dist/script-model.js';
import { estimateScriptDuration } from '../dist/script-duration.js';

const timing = JSON.parse(readFileSync(new URL('../../../docs/film/hurricanes-9min-v2g.narration-timing.json', import.meta.url)));
const KEYS = ['hook', 'context', 'event', 'science', 'consequences', 'consequences', 'conclusion'];
const filmScript = () => {
  const r = validateScriptDocument({
    schema: 'script.v1', projectId: '00000000-0000-4000-8000-000000000117', title: 'Hurricanes (063 v2g)', language: 'en',
    basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) }, templateVersion: 'script-template-111-v1',
    sections: timing.chapters.map((c, i) => ({ id: 's' + i, key: KEYS[i], title: c.title, segments: c.paragraphs.map((p) => ({ id: p.id, text: p.text, sourceRefs: [], expectedDurationSeconds: segmentSeconds(p.text) })) })),
  });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  return r.document;
};

test('117: estimate matches the measured 10-minute film within 3 %', () => {
  const est = estimateScriptDuration(filmScript());
  const measured = timing.durationFrames / timing.fps;
  assert.ok(Math.abs(est.totalSeconds - measured) / measured < 0.03, `estimate ${est.totalSeconds}s vs measured ${measured}s`);
  assert.equal(est.format, 'long_form');
  assert.equal(est.words, 1135);
});

const fact = (claimId, statement) => ({ claimId, statement, figure: null, keyFigure: false, verdict: 'confirmed', when: '', caveats: [], sources: [] });

test('117: a thin script is not stretched — only unused reviewed material is pointed to', () => {
  const example = JSON.parse(readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url)));
  const doc = validateScriptDocument(example).document;
  const brief = { facts: [fact('claim-example-1', 'Used.'), fact('claim-example-2', 'Used too.'), fact('c9', 'Rainfall reached 300 mm.')], uncertainties: [{ claimId: 'u1', text: 'Damage is not known.' }] };
  const est = estimateScriptDuration(doc, brief);
  assert.equal(est.format, 'too_short');
  assert.deepEqual(est.unusedMaterial.map((u) => u.claimId), ['c9', 'u1']);
  assert.match(est.warnings.join(' '), /only if they serve the story/);
  const none = estimateScriptDuration(doc, { facts: brief.facts.slice(0, 2), uncertainties: [] });
  assert.deepEqual(none.unusedMaterial, []);
  assert.match(none.warnings.join(' '), /keep the film short.*Do not stretch/);
  // Every suggestion is an existing claim of the brief, nothing else.
  const ids = new Set([...brief.facts.map((f) => f.claimId), 'u1']);
  assert.ok(est.unusedMaterial.every((u) => ids.has(u.claimId)));
});

test('117: sections above their budget and films above ten minutes are flagged', () => {
  const doc = filmScript();
  doc.sections[0].segments = [...doc.sections[0].segments, ...doc.sections[2].segments.map((g) => ({ ...g, id: g.id + 'x' }))];
  const est = estimateScriptDuration(doc);
  assert.ok(est.sections[0].overBudget);
  assert.match(est.warnings.join(' '), /Hook runs/);
  assert.match(est.warnings.join(' '), /above 10 minutes/);
});

test('117: a slower voice changes the estimate', () => {
  const doc = filmScript();
  const slow = estimateScriptDuration(doc, null, { wordsPerSecond: 1.8 });
  assert.ok(slow.totalSeconds > estimateScriptDuration(doc).totalSeconds + 60);
});
