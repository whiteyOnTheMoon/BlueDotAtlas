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

test('137 compile: one shot per scene, contiguous frames, media and text cards', () => {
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
      ['footage_fullscreen', 'cut', 'ken_burns'],
      ['text_card', 'crossfade', 'none'],
      ['footage_fullscreen', 'crossfade', 'push_in'],
    ],
  );
  assert.equal(shots[0].overlays[0].style, 'source_credit');
  assert.equal(shots[0].overlays[0].text, 'Synthetic Agency / CC BY 4.0');
  assert.equal(shots[1].overlays[0].text, 'Carbon cycle');
  assert.deepEqual(shots[2].overlays, []);
  assert.deepEqual(mediaIds, [IMG, VID]);
  assert.deepEqual(
    doc.assets.map((a) => [a.id, a.kind, a.rightsStatus]),
    [
      [assetRefId(IMG), 'still', 'cleared'],
      [assetRefId(VID), 'footage', 'cleared'],
    ],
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
