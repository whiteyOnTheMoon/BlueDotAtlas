// Roadmap 107: search plan from a topic brief and ranking of the hits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  eventTerm,
  initialSearchPlan,
  rankInitialCandidates,
  titleKeywords,
} from '../dist/media-initial-search.js';

const brief = {
  topic: { title: 'Tropical cyclone Talia [x1]', categoryLabel: 'Extreme weather', places: ['Jamaica'] },
  chronology: [{ at: '2026-12-10T00:00:00Z' }, { at: '2026-12-12T00:00:00Z' }],
  visualIdeas: [
    { type: 'map', idea: 'Locator map of Jamaica' },
    { type: 'footage', idea: 'Satellite loop of the storm (GOES/Himawari imagery, rights to check)' },
  ],
};

test('107: keywords and event terms', () => {
  assert.deepEqual(titleKeywords('Hurricane Wren strengthens near Belize [tag]'), ['Wren', 'Belize', 'Hurricane', 'strengthens']);
  assert.deepEqual(titleKeywords('Tropical cyclone Talia'), ['Talia', 'Tropical', 'cyclone']);
  assert.equal(eventTerm('Strong earthquake shakes Chile'), 'earthquake');
  assert.equal(eventTerm('Flooding in Valencia'), 'flood');
  assert.equal(eventTerm('Quiet day'), null);
});

test('107: the plan reads keywords, event, place, time window and visual needs', () => {
  const plan = initialSearchPlan({ topicKey: 't', snapshotVersion: 2, brief });
  assert.equal(plan.version, 'initial-search-107-v1');
  assert.equal(plan.snapshotVersion, 2);
  assert.equal(plan.event, 'hurricane');
  assert.equal(plan.place, 'Jamaica');
  assert.deepEqual(plan.window, { from: 2026, to: 2026 });
  const texts = plan.queries.map((q) => q.text);
  assert.equal(plan.queries[0].purpose, 'topic');
  assert.match(plan.queries[0].text, /Talia/);
  assert.ok(texts.includes('hurricane Jamaica'));
  assert.ok(texts.includes('hurricane satellite'));
  assert.ok(texts.includes('Jamaica from space'));
  assert.ok(plan.queries.length <= 6);
  assert.equal(new Set(texts.map((t) => t.toLowerCase())).size, texts.length, 'no duplicate queries');
  assert.deepEqual(plan.queries.map((q) => q.id), plan.queries.map((_, i) => 'q' + (i + 1)));
  assert.deepEqual(initialSearchPlan({ topicKey: 't', snapshotVersion: 2, brief }), plan);
  // Without title words, place or event the category is the fallback.
  const bare = initialSearchPlan({ topicKey: 't', snapshotVersion: 1, brief: { topic: { title: '[x]', categoryLabel: 'Oceans', places: [] }, chronology: [], visualIdeas: [] } });
  assert.deepEqual(bare.queries.map((q) => q.text), ['Oceans']);
  assert.equal(bare.window, null);
});

test('107: ranking merges hits and explains the score', () => {
  const plan = initialSearchPlan({ topicKey: 't', snapshotVersion: 1, brief });
  const c = (id, over = {}) => ({
    provider: 'p', providerAssetId: id, kind: 'image', title: 'x', description: null,
    publishedAt: null, width: null, height: null, durationMs: null, tags: [], ...over,
  });
  const good = c('good', { kind: 'video', title: 'Cyclone Talia over Jamaica', width: 1920, height: 1080, publishedAt: '2026-12-11T00:00:00Z' });
  const old = c('old', { title: 'Hurricane Gilbert', width: 640, height: 960, publishedAt: '1988-09-12T00:00:00Z' });
  const ranked = rankInitialCandidates(plan, [
    { queryId: 'q1', candidate: good },
    { queryId: 'q2', candidate: good },
    { queryId: 'q2', candidate: old },
  ]);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].candidate.providerAssetId, 'good');
  assert.deepEqual(ranked[0].queryIds, ['q1', 'q2']);
  for (const r of ['several_queries', 'title_match', 'place_match', 'event_match', 'full_hd', 'landscape', 'in_time_window', 'video'])
    assert.ok(ranked[0].reasons.includes(r), r);
  assert.ok(ranked[1].reasons.includes('low_resolution') && ranked[1].reasons.includes('portrait') && ranked[1].reasons.includes('outside_time_window'));
  assert.ok(ranked[0].score > ranked[1].score && ranked[0].score <= 100);
  const many = Array.from({ length: 60 }, (_, i) => ({ queryId: 'q1', candidate: c('i' + i) }));
  assert.equal(rankInitialCandidates(plan, many).length, 40);
});
