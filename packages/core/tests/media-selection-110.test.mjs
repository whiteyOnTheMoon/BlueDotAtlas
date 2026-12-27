// Roadmap 110: ranking per scene, automatic preselection that never overrides a deliberate
// selection, and validation of manual changes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoPreselect, parseSceneSelection, rankSceneOptions } from '../dist/media-selection.js';
import { scenePlan } from '../dist/scene-media-search.js';

const seg = (id, kind, subject, seconds, tempo = 'medium') => ({
  sectionId: 's-' + id,
  section: 'event',
  segmentId: id,
  expectedDurationSeconds: seconds,
  visualIntent: kind ? { kind, subject, tempo, variants: [] } : null,
});
const segments = [
  seg('g1', 'footage', 'Satellite loop of the storm during rapid intensification', 16, 'calm'),
  seg('g2', 'still', 'Flooded coast road after the storm surge', 4, 'fast'),
  seg('g3', 'map', 'Where it happened', 6),
];
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const asset = (n, kind, title, extra = {}) => ({
  id: id(n),
  kind,
  title,
  width: 1920,
  height: 1080,
  durationMs: kind === 'video' ? 12_000 : null,
  fileSha256: null,
  rights: 'approved',
  ...extra,
});
const assets = [
  asset(1, 'video', 'Satellite storm rapid intensification loop'),
  asset(2, 'video', 'Storm intensification satellite clip', {
    durationMs: 3000,
    rights: 'pending',
    width: 1280,
    height: 720,
  }),
  asset(3, 'video', 'Satellite storm intensification seen from orbit', { rights: 'blocked' }),
  asset(4, 'image', 'Flooded coast road storm surge', { width: 800, height: 1200 }),
  asset(5, 'image', 'Harbour at sunset'),
];
const plan = scenePlan({
  scriptVersion: 2,
  scriptHash: 'a'.repeat(64),
  segments,
  topic: null,
  assets: assets.map((a) => ({
    id: a.id,
    kind: a.kind,
    title: a.title,
    usable: a.rights === 'approved',
  })),
});
const need = (sid) => plan.needs.find((n) => n.segmentId === sid);

test('110: options ranked by motif, quality and rights with reasons', () => {
  const o = rankSceneOptions({ need: need('g1'), segment: segments[0], assets });
  assert.deepEqual(o.map((x) => x.assetId).slice(0, 3), [id(1), id(3), id(2)]);
  const top = o[0];
  assert.ok(
    top.reasons.includes('motif_match') &&
      top.reasons.includes('full_hd') &&
      top.reasons.includes('long_enough') &&
      top.reasons.includes('rights_approved'),
  );
  assert.equal(top.score, Math.min(100, top.motif + top.quality + top.rights));
  const short = o.find((x) => x.assetId === id(2));
  assert.ok(
    short.reasons.includes('too_short') &&
      short.reasons.includes('rights_pending') &&
      short.reasons.includes('hd'),
  );
  assert.equal(o.find((x) => x.assetId === id(3)).usable, false);
  // Images are options for footage scenes too; a non-matching one ranks low.
  const harbour = o.find((x) => x.assetId === id(5));
  assert.ok(harbour.reasons.includes('no_motif_match'));
  assert.ok(
    o.filter((x) => x.matches).every((x) => x.score > harbour.score),
    'every motif match ranks above it',
  );
  // Still scenes only take images; a favourite comes first.
  const stills = rankSceneOptions({
    need: need('g2'),
    segment: segments[1],
    assets,
    favorites: [id(5)],
  });
  assert.deepEqual(
    stills.map((x) => x.assetId),
    [id(5), id(4)],
  );
  assert.ok(stills[0].reasons.includes('favorite'));
  assert.ok(stills[1].reasons.includes('portrait'));
  assert.deepEqual(rankSceneOptions({ need: need('g3'), segment: segments[2], assets }), []);
});

test('110: preselection fills open scenes and never overrides a deliberate selection', () => {
  let r = autoPreselect({ plan, segments, assets, current: {} });
  assert.deepEqual(
    r.selection.g1.assigned,
    [id(1), id(2)],
    'two shots: best usable matches, blocked skipped',
  );
  assert.equal(r.selection.g1.source, 'auto');
  assert.deepEqual(r.selection.g2.assigned, [id(4)]);
  assert.equal(r.selection.g3, undefined, 'renderer scenes get no selection');
  assert.deepEqual(r.changed.sort(), ['g1', 'g2']);

  // Rejected items are skipped, favourites come first even without a motif match.
  r = autoPreselect({
    plan,
    segments,
    assets,
    current: {
      g1: { assigned: [], rejected: [id(2)], favorites: [], confirmed: false, source: 'auto' },
      g2: { assigned: [], rejected: [], favorites: [id(5)], confirmed: false, source: 'auto' },
    },
  });
  assert.deepEqual(r.selection.g1.assigned, [id(1)]);
  assert.deepEqual(r.selection.g1.rejected, [id(2)]);
  assert.deepEqual(r.selection.g2.assigned, [id(5)], 'g2 needs one shot: the favourite');

  // Confirmed and hand-made selections stay exactly as they are.
  const confirmed = {
    assigned: [id(5)],
    rejected: [id(1)],
    favorites: [],
    confirmed: true,
    source: 'auto',
  };
  const manual = { assigned: [], rejected: [], favorites: [], confirmed: false, source: 'manual' };
  r = autoPreselect({ plan, segments, assets, current: { g1: confirmed, g2: manual } });
  assert.deepEqual(r.selection.g1, confirmed);
  assert.deepEqual(r.selection.g2, manual);
  assert.deepEqual(r.kept.sort(), ['g1', 'g2']);
  assert.deepEqual(r.changed, []);
  // Running it twice changes nothing.
  const once = autoPreselect({ plan, segments, assets, current: {} });
  const twice = autoPreselect({ plan, segments, assets, current: once.selection });
  assert.deepEqual(twice.changed, []);
});

test('110: manual change validation', () => {
  const ok = {
    segmentId: 'g1',
    assigned: [id(1)],
    rejected: [id(2)],
    favorites: [id(1)],
    confirmed: true,
    expectedVersion: 3,
  };
  assert.equal(parseSceneSelection(ok).ok, true);
  assert.equal(parseSceneSelection({ ...ok, assigned: [id(2)] }).field, 'rejected');
  assert.equal(parseSceneSelection({ ...ok, assigned: [id(1), id(1)] }).field, 'assigned');
  assert.equal(parseSceneSelection({ ...ok, favorites: ['x'] }).field, 'favorites');
  assert.equal(parseSceneSelection({ ...ok, confirmed: 'yes' }).field, 'confirmed');
  assert.equal(parseSceneSelection({ ...ok, expectedVersion: -1 }).field, 'expectedVersion');
  assert.equal(parseSceneSelection({ ...ok, segmentId: '1x' }).field, 'segmentId');
  const { expectedVersion, ...missing } = ok;
  assert.equal(parseSceneSelection(missing).field, 'body');
});

test('DEC-191: in a footage scene a video comes before a better-scored photo', () => {
  const photo = asset(6, 'image', 'Satellite storm rapid intensification loop photo');
  const clip = asset(7, 'video', 'Storm clip', { width: 640, height: 360, durationMs: 1000 });
  const o = rankSceneOptions({ need: need('g1'), segment: segments[0], assets: [photo, clip] });
  assert.ok(o[1].score > o[0].score || o[0].kind === 'video', 'the photo may score higher');
  assert.deepEqual(
    o.map((x) => x.kind),
    ['video', 'image'],
  );
});
