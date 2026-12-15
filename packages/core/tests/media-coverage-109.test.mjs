// Roadmap 109: MediaCoverage report (shots, length, quality, repetitions, fallbacks).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assetIssues, mediaCoverage, parseCoverageFallback } from '../dist/media-coverage.js';
import { scenePlan } from '../dist/scene-media-search.js';

const seg = (id, kind, subject, seconds, tempo = 'medium') => ({
  sectionId: 's-' + id, section: 'event', segmentId: id, expectedDurationSeconds: seconds,
  visualIntent: kind ? { kind, subject, tempo, variants: [] } : null,
});
const segments = [
  seg('g1', 'footage', 'Satellite loop of the storm during rapid intensification', 16, 'calm'),
  seg('g2', 'footage', 'Storm surge flooding the coast road', 12, 'medium'),
  seg('g3', 'still', 'Satellite view of the storm eye', 4, 'fast'),
  seg('g4', 'diagram', 'Evaporation and condensation', 8),
];
const asset = (id, kind, title, extra = {}) => ({
  id, kind, title, width: 1920, height: 1080, durationMs: kind === 'video' ? 12_000 : null,
  fileSha256: null, rights: 'approved', ...extra,
});
const assets = [
  asset('A1', 'video', 'Satellite storm rapid intensification loop'),
  asset('A2', 'video', 'Storm intensification satellite clip', { durationMs: 3000, rights: 'pending' }),
  asset('A3', 'image', 'Satellite view of the storm eye', { width: 600, height: 900, fileSha256: 'f'.repeat(64) }),
  asset('A4', 'image', 'Eye of the storm from satellite', { fileSha256: 'f'.repeat(64), rights: 'blocked' }),
];
const build = (fallbacks = []) => {
  const plan = scenePlan({
    scriptVersion: 4, scriptHash: 'b'.repeat(64), segments, topic: null,
    assets: assets.map((a) => ({ id: a.id, kind: a.kind, title: a.title, usable: a.rights === 'approved' })),
  });
  return mediaCoverage({ plan, segments, assets, fallbacks });
};

test('109: asset issues', () => {
  assert.deepEqual(assetIssues(asset('x', 'video', 't', { width: 1280, height: 720 }), 8), []);
  assert.deepEqual(assetIssues(asset('x', 'video', 't', { width: 720, height: 1280, durationMs: 5000, rights: 'pending' }), 8), ['low_resolution', 'portrait', 'too_short', 'rights_pending']);
  assert.deepEqual(assetIssues(asset('x', 'image', 't', { rights: 'blocked' }), 4), ['rights_blocked']);
});

test('109: coverage per scene with length, quality, repetitions and duplicates', () => {
  const r = build();
  const s = Object.fromEntries(r.scenes.map((x) => [x.segmentId, x]));
  // g1: 16 s calm = 2 shots; A1 + A2 (+ the satellite stills) match.
  assert.equal(s.g1.shotsNeeded, 2);
  assert.equal(s.g1.status, 'covered');
  assert.ok(s.g1.clips.some((c) => c.id === 'A2' && c.issues.includes('too_short') && c.issues.includes('rights_pending')));
  assert.ok(s.g1.warnings.some((w) => /clips? shorter than one shot/.test(w)));
  assert.ok(s.g1.warnings.some((w) => /without project rights yet/.test(w)));
  // g2: nothing matches: gap of 2.
  assert.equal(s.g2.status, 'gap');
  assert.equal(s.g2.gap, 2);
  assert.match(s.g2.warnings[0], /Needs 2 shots, 0 matching items/);
  // g3: the two stills are the same file, one low-resolution portrait, one blocked.
  const a3 = s.g3.clips.find((c) => c.id === 'A3');
  assert.deepEqual(a3.sameFileAs, ['A4']);
  assert.ok(a3.issues.includes('low_resolution') && a3.issues.includes('portrait'));
  assert.ok(s.g3.warnings.some((w) => /same file as another item/.test(w)));
  assert.ok(s.g3.warnings.some((w) => /blocked for this project/.test(w)));
  // Items matching two scenes are repetitions.
  assert.ok(r.summary.repeated >= 1);
  assert.ok(s.g3.clips.some((c) => c.alsoIn.includes('g1')));
  assert.equal(s.g4.status, 'generated');
  assert.equal(r.summary.searchable, 3);
  assert.equal(r.summary.gaps, 1);
  assert.equal(r.summary.duplicateFiles, 2);
});

test('109: a documented fallback closes a gap only for the motif it was written for', () => {
  const fb = { segmentId: 'g2', subject: 'Storm surge flooding the coast road', kind: 'generated_graphic', reason: 'No surge footage; the renderer shows the map with the surge height.', revision: 1, createdAt: '2026-12-14T10:00:00Z' };
  let r = build([fb]);
  let g2 = r.scenes.find((x) => x.segmentId === 'g2');
  assert.equal(g2.status, 'fallback');
  assert.equal(g2.fallback.kind, 'generated_graphic');
  assert.equal(r.summary.gaps, 0);
  assert.equal(r.summary.fallbacks, 1);
  r = build([{ ...fb, subject: 'An older motif' }]);
  g2 = r.scenes.find((x) => x.segmentId === 'g2');
  assert.equal(g2.status, 'gap');
  assert.equal(g2.outdatedFallback, true);
  r = build([{ ...fb, kind: 'withdrawn', revision: 2 }]);
  assert.equal(r.scenes.find((x) => x.segmentId === 'g2').status, 'gap');
  assert.equal(r.scenes.find((x) => x.segmentId === 'g2').outdatedFallback, false);
});

test('109: fallback input validation', () => {
  assert.equal(parseCoverageFallback({ segmentId: 'g-hook-1', kind: 'variant', reason: 'Use the still variant.' }).ok, true);
  assert.equal(parseCoverageFallback({ segmentId: 'g1', kind: 'variant' }).ok, false);
  assert.equal(parseCoverageFallback({ segmentId: 'g1', kind: 'magic', reason: 'long enough reason' }).field, 'kind');
  assert.equal(parseCoverageFallback({ segmentId: 'g1', kind: 'variant', reason: 'short' }).field, 'reason');
  assert.equal(parseCoverageFallback({ segmentId: '1bad', kind: 'variant', reason: 'long enough reason' }).field, 'segmentId');
  assert.equal(parseCoverageFallback({ segmentId: 'g1', kind: 'variant', reason: 'long enough reason', x: 1 }).ok, false);
});
