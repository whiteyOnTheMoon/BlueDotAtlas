// Roadmap 135: SceneDirectorJob. Data is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directScenes, GAP_TEXT, SCENE_DIRECTOR_VERSION } from '../dist/scene-director.js';

const seg = (id, over = {}) => ({
  segmentId: id,
  sectionId: 's-' + id,
  section: 'science',
  text: 'Synthetic text ' + id,
  claimIds: ['c-1'],
  visualIntent: { kind: 'footage', subject: 'Synthetic subject' },
  animationIntent: null,
  ...over,
});
const base = (over = {}) => ({
  script: { version: 2, hash: 'a'.repeat(64) },
  segments: [seg('g-1'), seg('g-2', { visualIntent: { kind: 'diagram', subject: 'Cycle' } })],
  narration: {
    takeId: '00000000-0000-4000-8000-000000000001',
    timingHash: 'b'.repeat(64),
    durationSeconds: 12.34567,
    segments: [
      { segmentId: 'g-1', start: 0.5, end: 5.25 },
      { segmentId: 'g-2', start: 5.6, end: 11.9 },
    ],
  },
  selection: { 'g-1': { assigned: ['m-1'], confirmed: true } },
  assets: [{ id: 'm-1', kind: 'video', rights: 'approved' }],
  fallbacks: {},
  ...over,
});

test('135 a complete plan gives every scene time, visual, source and medium', () => {
  const plan = directScenes(base());
  assert.equal(plan.version, SCENE_DIRECTOR_VERSION);
  assert.equal(plan.ready, true);
  assert.deepEqual(plan.summary, { scenes: 2, complete: 2, gaps: 0 });
  assert.equal(plan.durationSeconds, 12.346);
  const [a, b] = plan.scenes;
  assert.deepEqual([a.start, a.end], [0.5, 5.25]);
  assert.deepEqual(a.medium, { type: 'media', assetIds: ['m-1'] });
  assert.deepEqual(a.sources, ['c-1']);
  assert.deepEqual(b.medium, {
    type: 'animation',
    animation: 'diagram_build',
    reason: 'generated_visual',
  });
});

test('135 without approved narration every scene lacks time and the plan is not ready', () => {
  const plan = directScenes(base({ narration: null }));
  assert.equal(plan.ready, false);
  assert.ok(plan.scenes.every((s) => s.gaps.includes('no_timing') && s.start === null));
  assert.equal(plan.takeId, null);
});

test('135 gaps are listed, never filled silently', () => {
  const plan = directScenes(
    base({
      segments: [
        seg('g-1', { claimIds: [] }),
        seg('g-2', { visualIntent: null }),
        seg('g-3'),
        seg('g-4', {
          section: 'conclusion',
          claimIds: [],
          visualIntent: { kind: 'text_card', subject: 'End' },
        }),
      ],
      selection: {
        'g-1': { assigned: ['m-1'], confirmed: true },
        'g-3': { assigned: ['m-2'], confirmed: true },
      },
      assets: [
        { id: 'm-1', kind: 'video', rights: 'approved' },
        { id: 'm-2', kind: 'image', rights: 'pending' },
      ],
    }),
  );
  const gaps = Object.fromEntries(plan.scenes.map((s) => [s.segmentId, s.gaps]));
  assert.deepEqual(gaps['g-1'], ['no_source']);
  assert.deepEqual(gaps['g-2'], ['no_visual']);
  assert.deepEqual(gaps['g-3'], ['no_timing', 'rights_not_cleared']);
  assert.deepEqual(gaps['g-4'], ['no_timing'], 'the conclusion needs no new source');
  assert.equal(plan.ready, false);
  for (const code of Object.keys(GAP_TEXT)) assert.ok(GAP_TEXT[code].length > 10);
});

test('135 a generated-graphic fallback becomes an animation; other fallbacks do not', () => {
  const plan = directScenes(
    base({
      segments: [seg('g-1'), seg('g-2')],
      selection: {},
      fallbacks: { 'g-1': 'generated_graphic', 'g-2': 'repeat_clip' },
    }),
  );
  assert.deepEqual(plan.scenes[0].medium, {
    type: 'animation',
    animation: 'ken_burns',
    reason: 'fallback',
  });
  assert.deepEqual(plan.scenes[1].gaps, ['no_medium']);
});

test('135 uncleared or unconfirmed media are warned about and left out', () => {
  const plan = directScenes(
    base({
      selection: { 'g-1': { assigned: ['m-1', 'm-2', 'gone'], confirmed: false } },
      assets: [
        { id: 'm-1', kind: 'video', rights: 'approved' },
        { id: 'm-2', kind: 'image', rights: 'blocked' },
      ],
    }),
  );
  const a = plan.scenes[0];
  assert.deepEqual(a.medium, { type: 'media', assetIds: ['m-1'] });
  assert.equal(a.warnings.length, 2);
  assert.equal(plan.ready, true);
});

test('135 an explicit animation intent wins over the default', () => {
  const plan = directScenes(
    base({
      segments: [
        seg('g-1', {
          visualIntent: { kind: 'map', subject: 'X' },
          animationIntent: { kind: 'zoom' },
        }),
      ],
    }),
  );
  assert.equal(plan.scenes[0].medium.animation, 'zoom');
  assert.equal(directScenes(base({ segments: [] })).ready, false, 'an empty plan is never ready');
});
