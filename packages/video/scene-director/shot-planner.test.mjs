// Roadmap 052 acceptance: no endless loops of the same B-roll without a stated reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FPS,
  PLANNER_RULES,
  RHYTHM_RULES,
  motifsOf,
  splitSpan,
  planShots,
  flatShots,
  rhythmReport,
  toShotPlan063,
} from './shot-planner.mjs';

const f = (seconds) => Math.round(seconds * FPS);
/** One chapter, three paragraphs about the same storm, with sentence pauses every ~4 s. */
function timing() {
  const paragraphs = [];
  let at = f(4);
  for (const [i, text] of [
    'Polo grew overnight. Polo kept growing. The storm was huge.',
    'Polo spun faster. Polo turned again. The eye closed.',
    'Polo reached the coast. Polo weakened. The rain stayed.',
  ].entries()) {
    const start = at;
    const end = start + f(12);
    paragraphs.push({
      id: `p${i}`,
      text,
      startFrame: start,
      endFrame: end,
      sentencePauseFrames: [start + f(4), start + f(8)],
    });
    at = end + f(1);
  }
  const speechEndFrame = paragraphs.at(-1).endFrame;
  return {
    chapters: [
      { index: 1, startFrame: f(3), paragraphs, speechEndFrame, endFrame: speechEndFrame + f(3) },
    ],
    outroStartFrame: speechEndFrame + f(3),
  };
}
const keywords = { polo: ['Polo'], eye: ['eye'], rain: ['rain'] };
const clip = (id, motifs, shotSize, seconds = 60) => ({
  id,
  kind: 'footage',
  shotSize,
  motifs,
  seconds,
});

test('motifs come from keywords at word starts, case-insensitive', () => {
  assert.deepEqual(motifsOf('Hurricane POLO and its eye', keywords), ['polo', 'eye']);
  assert.deepEqual(motifsOf('Apollo rained', keywords), ['rain']);
});

test('spans split at sentence pauses into 3–12 s shots near the target length', () => {
  const pauses = [f(4), f(8), f(13), f(19), f(24)];
  const cuts = splitSpan(0, f(30), pauses);
  const pieces = [0, ...cuts, f(30)].slice(1).map((to, i, all) => to - [0, ...cuts][i]);
  for (const p of pieces)
    assert.ok(
      p >= f(PLANNER_RULES.minShotSeconds) && p <= f(PLANNER_RULES.maxShotSeconds),
      String(pieces),
    );
  for (const c of cuts) assert.ok(pauses.includes(c));
  assert.deepEqual(
    splitSpan(0, f(2), [f(1)]),
    [],
    'a span shorter than the minimum stays one shot',
  );
});

test('with several Polo clips the planner alternates them and never loops one', () => {
  const catalog = {
    motifKeywords: keywords,
    items: [
      clip('polo-a', ['polo'], 'wide'),
      clip('polo-b', ['polo', 'eye'], 'close'),
      clip('ocean', ['rain'], 'global'),
    ],
  };
  const plan = planShots(timing(), catalog);
  const shots = flatShots(plan);
  const report = rhythmReport(shots);
  assert.equal(report.ok, true, JSON.stringify(report.findings));
  assert.equal(report.metrics.maxSameClipRun, 1);
  assert.ok(
    shots.filter((s) => s.asset).every((s, i, all) => i === 0 || s.asset !== all[i - 1].asset),
  );
  assert.ok(report.metrics.sizeChangeRate >= PLANNER_RULES.minSizeChangeRate);
});

test('with only one Polo clip a repeat is allowed but carries its reason', () => {
  const catalog = {
    motifKeywords: keywords,
    items: [clip('polo-only', ['polo'], 'wide', 200), clip('waves', ['rain'], 'close')],
  };
  const shots = flatShots(planShots(timing(), catalog));
  const repeats = shots.filter((s, i) => i > 0 && s.asset && s.asset === shots[i - 1].asset);
  assert.ok(repeats.length > 0, 'the single Polo clip has to repeat');
  for (const s of repeats) assert.match(s.justification, /only free clip showing polo/);
  assert.equal(rhythmReport(shots).findings.filter((x) => x.code === 'BROLL_LOOP').length, 0);
});

test('every clip respects in-point, tail guard and is never reused', () => {
  const catalog = {
    motifKeywords: keywords,
    items: [
      clip('polo-a', ['polo'], 'wide', 30),
      clip('polo-b', ['polo'], 'close', 30),
      clip('late', ['rain'], 'global', 40),
    ],
  };
  catalog.items[2].usableFrom = 6;
  const shots = flatShots(planShots(timing(), catalog));
  for (const s of shots.filter((x) => x.asset)) {
    const item = catalog.items.find((x) => x.id === s.asset);
    assert.ok(
      s.in >= Math.max(PLANNER_RULES.minIn, item.usableFrom ?? 0),
      `${s.asset} starts at ${s.in}`,
    );
    assert.ok(
      s.in + s.frames / FPS + PLANNER_RULES.blendSeconds <=
        item.seconds - PLANNER_RULES.tailGuard + 1e-6,
      `${s.asset} reaches into the tail`,
    );
  }
  assert.equal(rhythmReport(shots).findings.filter((x) => x.code === 'SEGMENT_REUSED').length, 0);
});

test('a deliberately looped B-roll plan is a blocker unless every repeat states why', () => {
  const shot = (asset, i, extra = {}) => ({
    asset,
    in: 3 + i * 8,
    frames: f(6),
    shotSize: 'wide',
    motif: 'polo',
    anim: 'push_in',
    ...extra,
  });
  const loop = [shot('polo', 0), shot('polo', 1), shot('polo', 2), shot('polo', 3)];
  const bad = rhythmReport(loop);
  assert.equal(bad.ok, false);
  assert.deepEqual([...new Set(bad.findings.map((x) => x.code))].sort(), [
    'BROLL_LOOP',
    'MOTIF_LOOP',
    'MOTION_MONOTONE',
    'SIZE_MONOTONE',
  ]);
  const justified = loop.map((s, i) => (i ? { ...s, justification: 'only clip of the event' } : s));
  assert.equal(rhythmReport(justified).ok, true);
  const reused = rhythmReport([
    shot('a', 0),
    { ...shot('b', 0), motif: 'x' },
    { ...shot('a', 0), shotSize: 'close' },
  ]);
  assert.ok(reused.findings.some((x) => x.code === 'SEGMENT_REUSED'));
  assert.deepEqual(Object.keys(RHYTHM_RULES).sort(), [
    'BROLL_LOOP',
    'MOTIF_LOOP',
    'MOTION_MONOTONE',
    'SEGMENT_REUSED',
    'SIZE_MONOTONE',
  ]);
});

test('the hurricane film planned from the catalog: valid scene, no loops, no 059 blockers', async () => {
  const repo = new URL('../../../', import.meta.url);
  const read = (p) => JSON.parse(readFileSync(new URL(p, repo), 'utf8'));
  const { SOURCE_SECONDS, buildScene063, sourceFit, segmentOverlaps } =
    await import('../../../scripts/build-scene-063.mjs');
  const { validateSceneDocument } = await import('../../core/dist/scene-schema/v1.js');
  const { lintScene, sentencePausesFromTiming } = await import('../qa/scene-lint.mjs');
  const { storyboardFrom063, plannableCatalog } =
    await import('../../../scripts/plan-shots-052.mjs');
  const timingV2g = read('docs/film/hurricanes-9min-v2g.narration-timing.json');
  const { catalog, refused } = plannableCatalog(
    read('docs/film/hurricanes-media-catalog-052.json'),
  );
  assert.ok(
    refused.some((r) => r.id === 'P60-VID-ALT-004'),
    'the blocked pilot clip is never planned',
  );
  assert.ok(catalog.items.every((x) => typeof x.seconds === 'number'));
  const plan = planShots(timingV2g, catalog, {
    storyboard: storyboardFrom063(read('docs/film/hurricanes-9min-v2g-shots.json')),
  });
  const report = rhythmReport(flatShots(plan));
  assert.equal(report.ok, true, JSON.stringify(report.findings));
  assert.equal(report.findings.length, 0);
  assert.ok(report.metrics.distinctClips >= 18);
  for (const s of flatShots(plan)) {
    assert.ok(s.reason, 'every shot states why it was chosen');
    assert.ok(
      !s.asset || catalog.items.some((x) => x.id === s.asset),
      `${s.asset} was refused by the 054 ranker`,
    );
  }
  const doc = buildScene063(toShotPlan063(plan), timingV2g);
  const v = validateSceneDocument(doc);
  assert.ok(v.ok, v.errors?.join('\n'));
  assert.deepEqual(
    (await sourceFit(doc, PLANNER_RULES.tailGuard)).filter((x) => !x.ok),
    [],
  );
  assert.deepEqual(await segmentOverlaps(doc), []);
  const lint = lintScene(doc, {
    validate: validateSceneDocument,
    assetSeconds: SOURCE_SECONDS,
    sentencePauses: sentencePausesFromTiming(timingV2g),
  });
  assert.equal(lint.blockers, 0);
});
