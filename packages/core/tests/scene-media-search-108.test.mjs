// Roadmap 108: coverage per scene and the scene-specific search plan.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankSceneCandidates, scenePlan, subjectKeywords } from '../dist/scene-media-search.js';

const seg = (id, kind, subject, seconds, tempo = 'medium', variants = []) => ({
  sectionId: 's-' + id, section: 'event', segmentId: id, expectedDurationSeconds: seconds,
  visualIntent: kind ? { kind, subject, tempo, variants } : null,
});
const segments = [
  seg('g1', 'footage', 'Satellite loop of Hurricane Ysolde near Jamaica', 13, 'calm', ['Still satellite image of the eye wall']),
  seg('g2', 'still', 'Flooded streets in Kingston', 5, 'fast'),
  seg('g3', 'map', 'Where: Jamaica', 6),
  seg('g4', null, '', 4),
];
const topic = { place: 'Jamaica', event: 'hurricane', window: { from: 2026, to: 2026 } };

test('108: subject keywords drop generic picture words', () => {
  assert.deepEqual(subjectKeywords('Satellite loop of Hurricane Ysolde near Jamaica'), ['Hurricane', 'Ysolde', 'Jamaica', 'Satellite']);
});

test('108: coverage per scene, gaps, skipped scenes and queries', () => {
  const plan = scenePlan({
    scriptVersion: 3, scriptHash: 'a'.repeat(64), segments, topic,
    assets: [
      { id: 'A1', kind: 'video', title: 'Hurricane Ysolde from orbit', usable: true },
      { id: 'A2', kind: 'image', title: 'Hurricane over Jamaica', usable: false },
      { id: 'A3', kind: 'image', title: 'Unrelated glacier', usable: true },
    ],
  });
  const n = Object.fromEntries(plan.needs.map((x) => [x.segmentId, x]));
  assert.equal(n.g1.shotsNeeded, 2); // 13 s calm (8 s per shot)
  assert.deepEqual(n.g1.matchingAssetIds, ['A1', 'A2']);
  assert.deepEqual(n.g1.usableAssetIds, ['A1']);
  assert.equal(n.g1.gap, 0);
  assert.equal(n.g2.shotsNeeded, 2); // 5 s fast (4 s per shot)
  assert.equal(n.g2.gap, 2);
  assert.equal(n.g3.skipped, 'generated');
  assert.equal(n.g4.skipped, 'no_intent');
  assert.ok(plan.queries.length >= 1 && plan.queries.every((q) => q.segmentId === 'g2'));
  assert.deepEqual(plan.queries[0], { id: 's1', text: 'Kingston Flooded streets', kinds: ['image'], purpose: 'visual', reason: 'Motif of the scene', segmentId: 'g2' });
  assert.ok(plan.queries.some((q) => q.text === 'Kingston Flooded Jamaica'));
  assert.deepEqual(n.g2.queryIds, plan.queries.map((q) => q.id));
  // Without matching media every footage/still scene has a gap; queries stay bounded.
  const empty = scenePlan({ scriptVersion: 1, scriptHash: 'b'.repeat(64), segments, topic, assets: [] });
  assert.equal(empty.needs.find((x) => x.segmentId === 'g1').gap, 2);
  assert.ok(empty.queries.length <= 12);
  assert.ok(empty.queries.some((q) => q.text === 'satellite eye wall'), 'variant query');
});

test('108: proposals per scene from its own queries, without project media', () => {
  const plan = scenePlan({ scriptVersion: 1, scriptHash: 'b'.repeat(64), segments, topic, assets: [] });
  const c = (id, title, kind = 'image') => ({ provider: 'p', providerAssetId: id, kind, title, description: null, publishedAt: null, width: 1920, height: 1080, durationMs: null, tags: [] });
  const g1q = plan.needs.find((x) => x.segmentId === 'g1').queryIds[0];
  const g2q = plan.needs.find((x) => x.segmentId === 'g2').queryIds[0];
  const proposals = rankSceneCandidates(plan, [
    { queryId: g1q, candidate: c('loop', 'Hurricane Ysolde satellite loop', 'video') },
    { queryId: g1q, candidate: c('known', 'Hurricane Ysolde') },
    { queryId: g2q, candidate: c('flood', 'Flooded streets of Kingston') },
  ], topic, new Set(['p\u0000known']));
  assert.deepEqual(proposals.map((p) => [p.segmentId, p.candidate.providerAssetId]), [['g1', 'loop'], ['g2', 'flood']]);
  assert.ok(proposals[0].reasons.includes('title_match'));
});
