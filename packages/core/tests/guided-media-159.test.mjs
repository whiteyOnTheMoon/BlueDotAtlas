// Roadmap 159 (DEC-183): a clip runs on over neighbouring scenes when footage is scarce.
// Scene director (documented "continue_clip" fallback, at most 3 scenes per clip) and the
// render compiler (the next scene continues where the previous one stopped). Synthetic data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverageFallbackKinds } from '../dist/media-coverage.js';
import { directScenes, MAX_CLIP_RUN } from '../dist/scene-director.js';
import { compileSceneDocument } from '../dist/studio-render.js';

const VID = '00000000-0000-4000-8000-0000000000b1';
const IMG = '00000000-0000-4000-8000-0000000000b2';
const seg = (id) => ({
  segmentId: id,
  sectionId: 's-' + id,
  section: 'event',
  text: 'Synthetic ' + id,
  claimIds: ['c-1'],
  visualIntent: { kind: 'footage', subject: 'Storm ' + id },
  animationIntent: null,
});
const ids = ['g-1', 'g-2', 'g-3', 'g-4', 'g-5'];
const plan = ({ selection, fallbacks, assets }) =>
  directScenes({
    script: { version: 3, hash: 'a'.repeat(64) },
    segments: ids.map(seg),
    narration: {
      takeId: '00000000-0000-4000-8000-000000000001',
      timingHash: 'b'.repeat(64),
      durationSeconds: 25,
      segments: ids.map((id, i) => ({ segmentId: id, start: i * 5, end: i * 5 + 4.8 })),
    },
    selection,
    assets: assets ?? [
      { id: VID, kind: 'video', rights: 'approved' },
      { id: IMG, kind: 'image', rights: 'approved' },
    ],
    fallbacks,
  });

test('159: continue_clip is a documented coverage fallback', () => {
  assert.ok(coverageFallbackKinds.includes('continue_clip'));
  assert.equal(MAX_CLIP_RUN, 3);
});

test('159: a scene without medium continues the clip of its neighbour, at most 3 scenes', () => {
  const p = plan({
    selection: {
      'g-1': { assigned: [VID], confirmed: true },
      'g-5': { assigned: [IMG], confirmed: true },
    },
    fallbacks: { 'g-2': 'continue_clip', 'g-3': 'continue_clip', 'g-4': 'continue_clip' },
  });
  const media = (id) => p.scenes.find((s) => s.segmentId === id).medium;
  assert.deepEqual(media('g-2'), { type: 'media', assetIds: [VID] });
  assert.deepEqual(media('g-3'), { type: 'media', assetIds: [VID] });
  // The fourth scene in a row would exceed 3; a still is no clip to run on: generated graphic.
  assert.deepEqual(media('g-4'), { type: 'animation', animation: 'ken_burns', reason: 'fallback' });
  assert.deepEqual(p.scenes.find((s) => s.segmentId === 'g-4').gaps, []);
  assert.match(p.scenes.find((s) => s.segmentId === 'g-4').warnings.join(' '), /generated graphic/);
  assert.match(
    p.scenes.find((s) => s.segmentId === 'g-2').warnings.join(' '),
    /previous scene runs on/,
  );
  assert.equal(p.ready, true);
});

test('159: without the fallback nothing is filled; the next scene is used when there is no previous clip', () => {
  const none = plan({ selection: { 'g-1': { assigned: [VID], confirmed: true } }, fallbacks: {} });
  assert.equal(none.scenes[1].medium, null, 'never filled silently');
  const next = plan({
    selection: Object.fromEntries(
      ids.slice(1).map((id) => [id, { assigned: [VID], confirmed: true }]),
    ),
    fallbacks: { 'g-1': 'continue_clip' },
  });
  assert.equal(next.scenes[0].medium.type, 'animation', 'g-2..g-5 already show the clip 4 times');
  const short = plan({
    selection: {
      'g-2': { assigned: [VID], confirmed: true },
      'g-3': { assigned: [IMG], confirmed: true },
      'g-4': { assigned: [IMG], confirmed: true },
      'g-5': { assigned: [IMG], confirmed: true },
    },
    fallbacks: { 'g-1': 'continue_clip' },
  });
  assert.deepEqual(short.scenes[0].medium, { type: 'media', assetIds: [VID] });
  assert.match(short.scenes[0].warnings.join(' '), /next scene runs on/);
  // A clip without cleared rights is never carried on.
  const pending = plan({
    selection: { 'g-1': { assigned: [VID], confirmed: true } },
    fallbacks: { 'g-2': 'continue_clip' },
    assets: [{ id: VID, kind: 'video', rights: 'pending' }],
  });
  assert.equal(pending.scenes[1].medium.type, 'animation');
});

test('159: the render compiler continues the clip where the previous scene stopped', () => {
  const p = plan({
    selection: {
      'g-1': { assigned: [VID], confirmed: true },
      'g-4': { assigned: [IMG], confirmed: true },
      'g-5': { assigned: [IMG], confirmed: true },
    },
    fallbacks: { 'g-2': 'continue_clip', 'g-3': 'continue_clip' },
  });
  assert.equal(p.ready, true);
  const texts = Object.fromEntries(ids.map((id) => [id, 'Narration ' + id]));
  const doc = (durationSeconds) =>
    compileSceneDocument({
      jobId: '12345678-0000-4000-8000-000000000159',
      title: 'Synthetic',
      plan: p,
      texts,
      media: [
        { id: VID, kind: 'video', credit: null, durationSeconds },
        { id: IMG, kind: 'image', credit: null },
      ],
    }).document;
  const shots = (d) => d.scenes.map((s) => s.shots[0]);
  const long = shots(doc(60));
  assert.deepEqual(
    long.slice(0, 3).map((s) => s.assetInFrame),
    [0, 150, 300],
  );
  assert.deepEqual(
    long.slice(1, 3).map((s) => s.transitionIn.type),
    ['cut', 'cut'],
  );
  assert.equal(long[3].assetInFrame, 0, 'a different medium starts at its beginning');
  // A clip too short for the whole run ends at its last frames instead of running out.
  const short = shots(doc(9));
  assert.equal(short[2].assetInFrame, 270 - 150);
  assert.ok(
    short.every(
      (s) => s.assetInFrame + s.duration.frames <= 270 || s.assetIds[0] !== short[0].assetIds[0],
    ),
  );
});

test('159: planSceneMedia mirrors the scene director (runs of at most 3, generated scenes break)', async () => {
  const { planSceneMedia } = await import('../dist/guided-wizard.js');
  const v = (id) => ({ assetId: id, kind: 'video' });
  const s = (id, medium = null, searchable = true) => ({ segmentId: id, medium, searchable });
  const plan = planSceneMedia([
    s('a', v('V1')),
    s('b'),
    s('c'),
    s('d'),
    s('e', null, false),
    s('f'),
    s('g', v('V2')),
    s('h', { assetId: 'I1', kind: 'image' }),
    s('i'),
  ]);
  assert.deepEqual(
    plan.map((p) => [p.use, p.assetId, p.from]),
    [
      ['media', 'V1', null],
      ['continue_clip', 'V1', 'previous'],
      ['continue_clip', 'V1', 'previous'],
      ['generated_graphic', null, null],
      ['renderer', null, null],
      ['continue_clip', 'V2', 'next'],
      ['media', 'V2', null],
      ['media', 'I1', null],
      ['generated_graphic', null, null],
    ],
  );
});

test('159: the wizard confirms only clear, documented licenses', async () => {
  const { wizardLicenseConfirmation } = await import('../dist/guided-wizard.js');
  const now = new Date('2026-12-24T12:00:00Z');
  const base = {
    status: 'unreviewed',
    licenseKind: 'cc_by',
    licenseName: 'CC BY 4.0',
    licenseVersion: '4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    licenseText: null,
    attributionRequired: true,
    attribution: 'Synthetic Author / Wikimedia Commons / CC BY 4.0',
    conditions: null,
    expiresAt: null,
  };
  const ok = wizardLicenseConfirmation(base, now);
  assert.equal(ok.status, 'cleared');
  assert.deepEqual(ok.usageContexts, ['internal_preview', 'film']);
  assert.equal(ok.checkedAt, now.toISOString());
  assert.match(ok.reason, /production wizard: CC BY 4\.0, credit "Synthetic Author/);
  for (const bad of [
    { licenseKind: 'unknown' },
    { licenseKind: 'cc_by_sa' },
    { licenseKind: 'cc_by_nc' },
    { licenseKind: 'provider_license' },
    { attribution: null },
    { licenseUrl: null },
    { licenseName: null },
    { status: 'blocked' },
    { status: 'cleared' },
    { expiresAt: '2026-12-01T00:00:00Z' },
  ])
    assert.equal(wizardLicenseConfirmation({ ...base, ...bad }, now), null, JSON.stringify(bad));
  assert.equal(wizardLicenseConfirmation(null, now), null);
  assert.ok(
    wizardLicenseConfirmation(
      { ...base, licenseKind: 'public_domain', attributionRequired: false, attribution: null },
      now,
    ),
  );
});
