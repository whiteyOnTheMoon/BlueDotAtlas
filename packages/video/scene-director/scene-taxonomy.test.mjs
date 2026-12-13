// Roadmap 051 acceptance: every scene has a checked main and substitute visualisation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VISUAL_TYPES, FALLBACKS, LAST_RESORT, describeVisuals } from './scene-taxonomy.mjs';

const clip = (id, motifs, extra = {}) => ({
  id,
  title: id,
  motifs,
  place: [],
  year: null,
  width: 1920,
  seconds: 60,
  usableFrom: 0,
  rights: { status: 'APPROVED', scope: 'PRIVATE_INTERNAL_TEST_ONLY', publicationAuthorized: false },
  viewed: true,
  issues: [],
  ...extra,
});
const catalogOf = (pairs) => ({ items: pairs.map(([id, visualType]) => ({ id, visualType })) });
const need = { id: 's1', title: 'Warm water', motifs: ['ocean-heat'], seconds: 6 };

test('the hierarchy covers all five types and ends in our own graphics or the text card', () => {
  assert.deepEqual(Object.keys(VISUAL_TYPES).sort(), [
    'animated_data',
    'cinematic_footage',
    'documentary_graphics',
    'earth_map',
    'scientific_animation',
  ]);
  for (const [type, chain] of Object.entries(FALLBACKS)) {
    assert.ok(!chain.includes(type), `${type} does not fall back to itself in the chain`);
    for (const t of chain) assert.ok(VISUAL_TYPES[t]);
    if (VISUAL_TYPES[type].source === 'asset') assert.equal(chain.at(-1), 'documentary_graphics');
  }
  assert.equal(LAST_RESORT, 'text_card');
});

test('main and substitute: another clip of the same type comes first', () => {
  const candidates = [
    clip('a', ['ocean-heat']),
    clip('b', ['ocean-heat']),
    clip('m', ['ocean-heat']),
  ];
  const r = describeVisuals(
    need,
    candidates,
    catalogOf([
      ['a', 'animated_data'],
      ['b', 'animated_data'],
      ['m', 'earth_map'],
    ]),
  );
  assert.equal(r.ok, true);
  assert.equal(r.main.type, 'animated_data');
  assert.equal(r.fallback.type, 'animated_data');
  assert.notEqual(r.fallback.assetId, r.main.assetId);
});

test('without a second clip the hierarchy is walked: data → map → own graphic → text card', () => {
  const candidates = [clip('a', ['ocean-heat']), clip('m', ['ocean-heat'])];
  const cat = catalogOf([
    ['a', 'animated_data'],
    ['m', 'earth_map'],
  ]);
  assert.equal(describeVisuals(need, candidates, cat).fallback.assetId, 'm');
  const noMap = describeVisuals({ ...need, dataRefs: ['sst-2025'] }, [candidates[0]], cat);
  assert.deepEqual(
    [noMap.fallback.type, noMap.fallback.dataRefs],
    ['documentary_graphics', ['sst-2025']],
  );
  const bare = describeVisuals(need, [candidates[0]], cat);
  assert.equal(bare.fallback.type, 'text_card');
  assert.equal(bare.fallback.text, 'Warm water');
  assert.equal(bare.ok, true);
});

test('unchecked clips are never main or substitute; they are reported as skipped', () => {
  const blocked = clip('blocked', ['ocean-heat'], {
    rights: { status: 'BLOCKED', scope: null, publicationAuthorized: false },
  });
  const unviewed = clip('unviewed', ['ocean-heat'], { viewed: false });
  const ok = clip('ok', ['ocean-heat']);
  const cat = catalogOf([
    ['blocked', 'cinematic_footage'],
    ['unviewed', 'scientific_animation'],
    ['ok', 'earth_map'],
  ]);
  const r = describeVisuals(
    { ...need, mainType: 'cinematic_footage' },
    [blocked, unviewed, ok],
    cat,
  );
  assert.equal(r.main.checked, false);
  assert.equal(r.ok, false, 'a storyboard main type without a checked clip stays open');
  assert.equal(r.fallback.assetId, 'ok');
  assert.match(
    r.skipped.find((s) => s.type === 'scientific_animation').why,
    /needs approval: NOT_VIEWED/,
  );
  const auto = describeVisuals(need, [blocked, unviewed, ok], cat);
  assert.equal(
    auto.main.assetId,
    'ok',
    'without a storyboard the main type follows the best checked clip',
  );
  assert.ok(![auto.main.assetId, auto.fallback.assetId].includes('blocked'));
});

test('the hurricane film: all 7 chapter scenes have a checked main and substitute', async () => {
  const { describeFilm } = await import('../../../scripts/describe-scenes-051.mjs');
  const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
  const results = describeFilm(
    read('docs/film/hurricanes-9min-v2g.narration-timing.json'),
    read('docs/film/hurricanes-9min-v2g.scene.json'),
  );
  assert.equal(results.length, 7);
  for (const r of results) {
    assert.ok(r.ok, `${r.needId}: ${JSON.stringify(r)}`);
    assert.ok(r.main.assetId, `${r.needId}: main is a clip`);
    assert.notEqual(r.fallback.assetId ?? r.fallback.type, r.main.assetId);
    for (const v of [r.main, r.fallback])
      assert.ok(
        !['P60-VID-002', 'P60-VID-ALT-004', 'F063-K17-SVS5394-GULFDIVE'].includes(v.assetId),
      );
  }
});
