// Roadmap 107: the planned queries run against every enabled provider; failures are reported
// per query and never stop the other queries. Synthetic adapter, injected fetch.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialSearchPlan } from '@bluedotatlas/core/media-initial-search';
import { fetchProviderJson, MediaRegistry, runInitialSearch } from '../dist/media/index.js';

const host = 'qa.example.org';
const item = (n) => ({
  provider: 'qa', providerAssetId: 'qa-' + n, kind: 'image', title: 'Hurricane over Jamaica ' + n,
  description: null, creator: null, originUrl: `https://${host}/i/${n}`, publishedAt: null,
  width: 1920, height: 1080, durationMs: null, preview: null, tags: [],
});
const adapter = {
  id: 'qa', name: 'QA', kinds: ['image', 'video'], optional: false, hosts: [host], keyVariable: null,
  termsUrl: `https://${host}/terms`, termsSummary: 'Synthetic.', termsCheckedOn: '2026-12-14',
  async search(q, ctx) {
    const data = await fetchProviderJson('qa', `https://${host}/s?q=${encodeURIComponent(q.text)}`, ctx, { hosts: [host] });
    return { provider: 'qa', candidates: data.ids.map(item), page: q.page, perPage: q.perPage, total: data.ids.length, hasMore: false };
  },
  async details() { throw new Error('unused'); },
};

test('107: runInitialSearch merges, ranks and reports failing queries', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams.get('q');
    seen.push(q);
    if (q === 'hurricane satellite') return new Response('down', { status: 503 });
    return new Response(JSON.stringify({ ids: q.includes('Jamaica') ? ['a', 'b'] : ['a'] }), { headers: { 'content-type': 'application/json' } });
  };
  const registry = new MediaRegistry([adapter], { env: {}, fetchImpl });
  const plan = initialSearchPlan({
    topicKey: 't', snapshotVersion: 1,
    brief: {
      topic: { title: 'Hurricane Talia', categoryLabel: null, places: ['Jamaica'] },
      chronology: [],
      visualIdeas: [{ type: 'footage', idea: 'Satellite loop of the storm' }],
    },
  });
  const { outcomes, suggestions } = await runInitialSearch(registry, plan);
  assert.equal(seen.length, plan.queries.length);
  assert.deepEqual(outcomes.map((o) => o.queryId), plan.queries.map((q) => q.id));
  const failed = outcomes.find((o) => o.queryId === plan.queries.find((q) => q.text === 'hurricane satellite').id);
  assert.equal(failed.providers[0].status, 'error');
  assert.deepEqual(suggestions.map((s) => s.candidate.providerAssetId), ['qa-a', 'qa-b']);
  assert.ok(suggestions[0].queryIds.length > suggestions[1].queryIds.length);
});
