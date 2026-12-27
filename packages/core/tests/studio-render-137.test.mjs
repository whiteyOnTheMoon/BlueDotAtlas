// Roadmap 137: studio render compile + ETA. Data is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directScenes } from '../dist/scene-director.js';
import {
  assetRefId,
  compileSceneDocument,
  renderEtaMinutes,
  STUDIO_RENDER_KIND,
} from '../dist/studio-render.js';

const IMG = '00000000-0000-4000-8000-0000000000a1';
const VID = '00000000-0000-4000-8000-0000000000a2';
const JOB = '12345678-0000-4000-8000-000000000001';
const seg = (id, section, over = {}) => ({
  segmentId: id,
  sectionId: 's-' + id,
  section,
  text: 'Synthetic text ' + id,
  claimIds: ['c-1'],
  visualIntent: { kind: 'footage', subject: 'Subject ' + id },
  animationIntent: null,
  ...over,
});
const plan = (over = {}) =>
  directScenes({
    script: { version: 2, hash: 'a'.repeat(64) },
    segments: [
      seg('g-1', 'hook'),
      seg('g-2', 'science', { visualIntent: { kind: 'diagram', subject: 'Carbon cycle' } }),
      seg('g-3', 'conclusion'),
    ],
    narration: {
      takeId: '00000000-0000-4000-8000-000000000001',
      timingHash: 'b'.repeat(64),
      durationSeconds: 15,
      segments: [
        { segmentId: 'g-1', start: 0.4, end: 4.8 },
        { segmentId: 'g-2', start: 5.2, end: 9.9 },
        { segmentId: 'g-3', start: 10.3, end: 14.6 },
      ],
    },
    selection: {
      'g-1': { assigned: [IMG], confirmed: true },
      'g-3': { assigned: [VID], confirmed: true },
    },
    assets: [
      { id: IMG, kind: 'image', rights: 'approved' },
      { id: VID, kind: 'video', rights: 'approved' },
    ],
    fallbacks: { 'g-2': { kind: 'generated_graphic', reason: 'Diagram is drawn' } },
    ...over,
  });

const texts = { 'g-1': 'Hook narration.', 'g-2': 'Science narration.', 'g-3': 'The end.' };
const media = [
  { id: IMG, kind: 'image', credit: 'Synthetic Agency / CC BY 4.0' },
  { id: VID, kind: 'video', credit: null },
];

test('137 compile: one shot per scene, contiguous frames, a video in every scene (DEC-191)', () => {
  const p = plan();
  assert.equal(p.ready, true);
  const { document: doc, mediaIds } = compileSceneDocument({
    jobId: JOB,
    title: 'Synthetic film',
    plan: p,
    texts,
    media,
  });
  assert.equal(STUDIO_RENDER_KIND, 'studio_film_137');
  assert.equal(doc.id, 'studio-12345678');
  assert.equal(doc.durationFrames, 450);
  assert.deepEqual(
    doc.scenes.map((s) => s.beat),
    ['arrival', 'meaning', 'takeaway'],
  );
  const shots = doc.scenes.map((s) => s.shots[0]);
  assert.deepEqual(
    shots.map((s) => s.duration.frames),
    [156, 153, 141],
  );
  assert.equal(
    shots.reduce((n, s) => n + s.duration.frames, 0),
    doc.durationFrames,
  );
  assert.deepEqual(
    shots.map((s) => [s.kind, s.transitionIn.type, s.animation.type]),
    [
      // g-1 only has a photo: the film has a video, so it shows the nearest video (g-3's) …
      ['footage_fullscreen', 'cut', 'push_in'],
      // … g-2 (no medium) lets it run on, and g-3 continues its own clip: no jump back.
      ['footage_fullscreen', 'cut', 'push_in'],
      ['footage_fullscreen', 'cut', 'push_in'],
    ],
  );
  assert.deepEqual(
    shots.map((s) => [s.assetIds[0], s.assetInFrame]),
    [
      [assetRefId(VID), 0],
      [assetRefId(VID), 156],
      [assetRefId(VID), 309],
    ],
  );
  assert.deepEqual(shots[0].overlays, []);
  assert.deepEqual(mediaIds, [VID]);
  assert.deepEqual(
    doc.assets.map((a) => [a.id, a.kind, a.rightsStatus]),
    [[assetRefId(VID), 'footage', 'cleared']],
  );
  // narration stays inside its scene, relative to the scene start
  assert.deepEqual(doc.scenes[0].narration[0], {
    id: 'N1',
    text: 'Hook narration.',
    startFrame: 12,
    endFrame: 144,
    sourceIds: [],
  });
  assert.equal(doc.scenes[1].narration[0].startFrame, 0);
  assert.equal(doc.publicationAuthorized, false);
});

test('DEC-190: brand intro and outro frame the film; the narration follows the intro', () => {
  const { document: doc } = compileSceneDocument({
    jobId: JOB,
    title: 'Synthetic film',
    plan: plan(),
    texts,
    media,
    brand: true,
  });
  assert.equal(doc.durationFrames, 75 + 450 + 180);
  assert.deepEqual(
    doc.scenes.map((s) => s.beat),
    ['intro', 'arrival', 'meaning', 'takeaway', 'outro'],
  );
  const shots = doc.scenes.map((s) => s.shots[0]);
  assert.deepEqual(
    shots.map((s) => [s.kind, s.transitionIn.type]),
    [
      ['brand_intro', 'cut'],
      ['footage_fullscreen', 'crossfade'],
      ['footage_fullscreen', 'cut'],
      ['footage_fullscreen', 'cut'],
      ['brand_outro', 'crossfade'],
    ],
  );
  assert.deepEqual(
    doc.assets.filter((a) => a.kind === 'brand').map((a) => a.id),
    ['brand-intro', 'brand-outro'],
  );
  assert.equal(doc.scenes[1].narration[0].startFrame, 12, 'narration stays scene-relative');
});

test('DEC-191: a clip runs on over at most 3 scenes, then the nearest other video', () => {
  const A = '00000000-0000-4000-8000-0000000000b1';
  const B = '00000000-0000-4000-8000-0000000000b2';
  const ids = ['g-1', 'g-2', 'g-3', 'g-4', 'g-5'];
  const p = directScenes({
    script: { version: 2, hash: 'a'.repeat(64) },
    segments: ids.map((id) => seg(id, 'context')),
    narration: {
      takeId: '00000000-0000-4000-8000-000000000001',
      timingHash: 'b'.repeat(64),
      durationSeconds: 25,
      segments: ids.map((id, i) => ({ segmentId: id, start: i * 5 + 0.2, end: i * 5 + 4.8 })),
    },
    selection: {
      'g-1': { assigned: [A], confirmed: true },
      'g-5': { assigned: [B, IMG], confirmed: true },
    },
    assets: [
      { id: A, kind: 'video', rights: 'approved' },
      { id: B, kind: 'video', rights: 'approved' },
      { id: IMG, kind: 'image', rights: 'approved' },
    ],
    fallbacks: Object.fromEntries(['g-2', 'g-3', 'g-4'].map((id) => [id, 'generated_graphic'])),
  });
  const { document: doc } = compileSceneDocument({
    jobId: JOB,
    title: 'x',
    plan: p,
    texts: {},
    media: [
      { id: A, kind: 'video', credit: null, durationSeconds: 60 },
      { id: B, kind: 'video', credit: null, durationSeconds: 60 },
      { id: IMG, kind: 'image', credit: null },
    ],
  });
  const shots = doc.scenes.map((s) => s.shots[0]);
  assert.deepEqual(
    shots.map((s) => [s.assetIds[0], s.assetInFrame, s.transitionIn.type]),
    [
      [assetRefId(A), 0, 'cut'],
      [assetRefId(A), 156, 'cut'],
      [assetRefId(A), 306, 'cut'],
      // A ran over three scenes: g-4 shows the nearest other video, g-5 continues it.
      [assetRefId(B), 0, 'crossfade'],
      [assetRefId(B), 150, 'cut'],
    ],
  );
  assert.ok(!doc.assets.some((a) => a.kind === 'still'), 'no photo while videos exist');
});

test('DEC-191: photos only when the film has no video at all', () => {
  const p = plan({
    selection: {
      'g-1': { assigned: [IMG], confirmed: true },
      'g-3': { assigned: [IMG], confirmed: true },
    },
  });
  const { document: doc } = compileSceneDocument({ jobId: JOB, title: 'x', plan: p, texts, media });
  assert.deepEqual(
    doc.scenes.map((s) => [s.shots[0].kind, s.shots[0].assetIds[0]]),
    [
      ['footage_fullscreen', assetRefId(IMG)],
      ['footage_fullscreen', assetRefId(IMG)],
      ['footage_fullscreen', assetRefId(IMG)],
    ],
  );
});

test('DEC-190: a text card only when the film has no picture at all', () => {
  const diagram = { visualIntent: { kind: 'diagram', subject: 'Drawn' } };
  const p = plan({
    segments: [
      seg('g-1', 'hook', diagram),
      seg('g-2', 'science', diagram),
      seg('g-3', 'conclusion', diagram),
    ],
    selection: {},
    fallbacks: {
      'g-1': { kind: 'generated_graphic', reason: 'x' },
      'g-2': { kind: 'generated_graphic', reason: 'x' },
      'g-3': { kind: 'generated_graphic', reason: 'x' },
    },
  });
  const { document: doc } = compileSceneDocument({ jobId: JOB, title: 'x', plan: p, texts, media });
  assert.deepEqual(
    doc.scenes.map((s) => s.shots[0].kind),
    ['text_card', 'text_card', 'text_card'],
  );
});

test('137 compile refuses plans that are not ready', () => {
  const p = plan({ selection: {}, fallbacks: {} });
  assert.equal(p.ready, false);
  assert.throws(
    () => compileSceneDocument({ jobId: JOB, title: 'x', plan: p, texts, media }),
    /ready scene plan/,
  );
});

test('137 ETA: benchmark before start, extrapolated while running, zero when done', () => {
  assert.equal(
    renderEtaMinutes({ status: 'queued', filmSeconds: 60, progressPct: 0, elapsedMs: null }),
    12,
  );
  assert.equal(
    renderEtaMinutes({ status: 'queued', filmSeconds: null, progressPct: 0, elapsedMs: null }),
    null,
  );
  assert.equal(
    renderEtaMinutes({ status: 'running', filmSeconds: 60, progressPct: 25, elapsedMs: 120000 }),
    6,
  );
  assert.equal(
    renderEtaMinutes({ status: 'running', filmSeconds: 60, progressPct: 2, elapsedMs: 5000 }),
    12,
  );
  for (const status of ['succeeded', 'failed', 'cancelled'])
    assert.equal(renderEtaMinutes({ status, filmSeconds: 60, progressPct: 50, elapsedMs: 1 }), 0);
});
