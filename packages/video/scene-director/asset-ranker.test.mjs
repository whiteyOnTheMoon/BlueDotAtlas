// Roadmap 054 acceptance: an unsuitable or unreviewed asset is never set without approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GATES,
  WEIGHTS,
  gatesFor,
  scoreFor,
  selectAsset,
  selectAll,
  explain,
  eligibleCatalog,
} from './asset-ranker.mjs';

const good = (id, extra = {}) => ({
  id,
  title: id,
  motifs: ['polo'],
  place: ['pacific'],
  year: 2026,
  width: 1920,
  seconds: 60,
  usableFrom: 0,
  rights: { status: 'APPROVED', scope: 'PRIVATE_INTERNAL_TEST_ONLY', publicationAuthorized: false },
  viewed: true,
  issues: [],
  ...extra,
});
const need = {
  id: 'p1',
  motifs: ['polo'],
  place: ['pacific'],
  period: { from: 2026, to: 2026 },
  seconds: 6,
};
const approval = (assetId, gates, extra = {}) => ({
  assetId,
  gates,
  by: 'owner',
  at: '2026-12-13',
  ...extra,
});

test('a reviewed, fitting clip is selected automatically with its reasons', () => {
  const r = selectAsset(need, [good('a'), good('b', { place: ['atlantic'] })]);
  assert.equal(r.status, 'selected');
  assert.equal(r.assetId, 'a');
  assert.match(r.why, /motif \+40 \(shows polo\)/);
  assert.match(r.why, /place \+15 \(in pacific\)/);
  const entry = r.ranking[0];
  assert.equal(Math.round(entry.factors.reduce((n, f) => n + f.points, 0) * 10) / 10, entry.score);
  assert.ok(entry.score <= 100);
});

for (const [gate, broken] of [
  [
    'RIGHTS_UNREVIEWED',
    { rights: { status: 'UNREVIEWED', scope: null, publicationAuthorized: false } },
  ],
  ['NOT_VIEWED', { viewed: false }],
  ['QUALITY_ISSUE', { issues: ['burned-in text'] }],
  ['RESOLUTION_LOW', { width: 1280 }],
  ['NO_MOTIF', { motifs: ['waves'] }],
]) {
  test(`${gate}: never set without approval, set with a matching approval`, () => {
    const candidate = good('x', broken);
    assert.deepEqual(
      gatesFor(need, candidate).map((g) => g.gate),
      [gate],
    );
    const refused = selectAsset(need, [candidate]);
    assert.equal(refused.status, 'needs_approval');
    assert.equal(refused.assetId, null, 'nothing is set');
    assert.equal(refused.proposal, 'x');
    assert.deepEqual(
      refused.openGates.map((g) => g.gate),
      [gate],
    );
    // Approval for another asset, another shot or another gate does not count.
    for (const wrong of [
      approval('y', [gate]),
      approval('x', [gate], { needId: 'p2' }),
      approval('x', ['TOO_SHORT']),
    ]) {
      assert.equal(selectAsset(need, [candidate], { approvals: [wrong] }).status, 'needs_approval');
    }
    const ok = selectAsset(need, [candidate], { approvals: [approval('x', [gate])] });
    assert.equal(ok.status, 'selected');
    assert.equal(ok.assetId, 'x');
    assert.deepEqual(
      ok.approvals.map((g) => [g.gate, g.approvedBy]),
      [[gate, 'owner']],
    );
  });
}

test('a blocked licence or a too short clip cannot be approved', () => {
  const blocked = good('blocked', {
    rights: { status: 'BLOCKED', scope: null, publicationAuthorized: false },
  });
  const short = good('short', { seconds: 10 });
  for (const c of [blocked, short]) {
    const r = selectAsset(need, [c], { approvals: [approval(c.id, '*')] });
    assert.equal(r.status, 'no_candidate');
    assert.equal(r.assetId, null);
  }
  assert.equal(GATES.RIGHTS_BLOCKED[0], false);
  assert.equal(GATES.TOO_SHORT[0], false);
});

test('a reviewed clip always wins over a better-scored clip with open gates', () => {
  const fancy = good('fancy', {
    width: 3840,
    rights: { status: 'UNREVIEWED', scope: null, publicationAuthorized: false },
  });
  const plain = good('plain', { place: ['atlantic'] });
  assert.ok(
    scoreFor(need, fancy).factors.find((f) => f.factor === 'resolution').points >
      scoreFor(need, plain).factors.find((f) => f.factor === 'resolution').points,
  );
  assert.equal(selectAsset(need, [fancy, plain]).assetId, 'plain');
});

test('publication needs cleared rights; a private-test approval does not lift it', () => {
  const c = good('private');
  const r = selectAsset(need, [c], { purpose: 'publication' });
  assert.equal(r.status, 'needs_approval');
  assert.deepEqual(
    r.openGates.map((g) => g.gate),
    ['NOT_CLEARED_FOR_PUBLICATION'],
  );
  assert.equal(
    selectAsset(need, [c], { purpose: 'publication', approvals: [approval('private', '*')] })
      .status,
    'needs_approval',
  );
  assert.equal(
    selectAsset(need, [c], {
      purpose: 'publication',
      approvals: [approval('private', '*', { scope: 'publication' })],
    }).status,
    'selected',
  );
  const cleared = good('cleared', {
    rights: { status: 'APPROVED', scope: 'PUBLIC', publicationAuthorized: true },
  });
  assert.equal(selectAsset(need, [c, cleared], { purpose: 'publication' }).assetId, 'cleared');
});

test('repetition lowers the score, so equal clips alternate', () => {
  const results = selectAll(
    [need, { ...need, id: 'p2' }, { ...need, id: 'p3' }],
    [good('a'), good('b')],
  );
  assert.deepEqual(
    results.map((r) => r.assetId),
    ['a', 'b', 'a'],
  );
  const second = results[1].ranking.find((x) => x.assetId === 'a');
  assert.ok(
    second.factors.some((f) => f.factor === 'repetition' && f.points === -WEIGHTS.repetition),
  );
  assert.match(explain(second), /repetition -8 \(already used 1×\)/);
});

test('period and place: closer years and matching regions score higher', () => {
  const near = scoreFor(need, good('n', { year: 2025 })).score;
  const far = scoreFor(need, good('f', { year: 2014 })).score;
  const global = scoreFor(need, good('g', { place: ['global'] })).score;
  const elsewhere = scoreFor(need, good('e', { place: ['atlantic'] })).score;
  assert.ok(near > far && global > elsewhere);
});

test('the real manifests: unreviewed and blocked pilot clips are never set; refused clips are named', async () => {
  const { loadMedia, needsFromTiming } = await import('../../../scripts/select-assets-054.mjs');
  const { readFileSync } = await import('node:fs');
  const { catalog, candidates, approvals } = loadMedia();
  const status = Object.fromEntries(candidates.map((c) => [c.id, c.rights.status]));
  assert.equal(status['P60-VID-002'], 'UNREVIEWED');
  assert.equal(status['P60-VID-ALT-004'], 'BLOCKED');
  // Even as the only clip that shows the motif, neither is set.
  const waves = { id: 'w', motifs: ['waves', 'clouds-rain'], seconds: 4 };
  const only = candidates.filter((c) => ['P60-VID-002', 'P60-VID-ALT-004'].includes(c.id));
  assert.equal(selectAsset(waves, only, { approvals }).assetId, null);
  const timing = JSON.parse(
    readFileSync(
      new URL('../../../docs/film/hurricanes-9min-v2g.narration-timing.json', import.meta.url),
      'utf8',
    ),
  );
  const results = selectAll(needsFromTiming(timing, catalog), candidates, { approvals });
  for (const r of results) {
    assert.ok(
      !['P60-VID-002', 'P60-VID-ALT-004', 'F063-K17-SVS5394-GULFDIVE'].includes(r.assetId),
      `${r.needId} set ${r.assetId}`,
    );
    if (r.status === 'selected')
      assert.ok(
        r.ranking[0].gates.every((g) => g.approvedBy),
        `${r.needId}: open gate`,
      );
  }
  assert.ok(results.filter((r) => r.status === 'selected').length >= 30);
  assert.ok(results.every((r) => r.status !== 'selected' || r.why.length > 0));
  // Publication: every clip is still private-test only, so nothing is set.
  assert.ok(
    selectAll(needsFromTiming(timing, catalog), candidates, {
      approvals,
      purpose: 'publication',
    }).every((r) => r.assetId === null),
  );
  // Need-independent refusals, as the 052 planner sees them.
  // P60-VID-001 (720p) is approved by the owner for private tests only (13.12.2026).
  assert.deepEqual(
    approvals.map((a) => [a.assetId, a.gates, a.scope]),
    [['P60-VID-001', ['RESOLUTION_LOW'], 'private_test']],
  );
  const oma = { id: 'oma', motifs: ['clouds-rain'], seconds: 6 };
  const omaOnly = candidates.filter((c) => c.id === 'P60-VID-001');
  const ranked = selectAsset(oma, omaOnly, { approvals });
  assert.equal(ranked.status, 'selected');
  assert.deepEqual(
    ranked.approvals.map((g) => g.gate),
    ['RESOLUTION_LOW'],
  );
  assert.equal(selectAsset(oma, omaOnly, { approvals, purpose: 'publication' }).assetId, null);
  const { refused } = eligibleCatalog(catalog, candidates, { approvals });
  assert.deepEqual(Object.fromEntries(refused.map((x) => [x.id, x.gates.map((g) => g.gate)])), {
    'P60-VID-002': ['RIGHTS_UNREVIEWED', 'NOT_VIEWED'],
    'P60-VID-ALT-004': ['RIGHTS_BLOCKED', 'NOT_VIEWED'],
    'F063-K17-SVS5394-GULFDIVE': ['QUALITY_ISSUE'],
  });
});
