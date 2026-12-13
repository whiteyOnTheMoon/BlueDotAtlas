// Roadmap 059 acceptance: deliberately bad timelines trigger defined findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FPS,
  LINT_RULES,
  lintScene,
  formatLintReport,
  sentencePausesFromTiming,
} from './scene-lint.mjs';

const s = (seconds) => Math.round(seconds * FPS);
const move = { type: 'zoom', fromScale: 1, toScale: 1.05 };
const fade = { type: 'crossfade', frames: 9 };
const asset = (id) => ({
  id,
  sourceIds: ['src-' + id],
  credit: 'Credit ' + id,
  rightsStatus: 'cleared',
});

/** A small, clean film: no findings at all. Each test breaks exactly one thing. */
function goodFilm() {
  return {
    assets: ['clip-a', 'clip-b', 'clip-c', 'map-1'].map(asset),
    sources: [],
    scenes: [
      {
        id: 'intro',
        shots: [
          { id: 'I', kind: 'brand_intro', assetIds: ['brand-intro'], duration: { frames: s(3) } },
        ],
        narration: [],
      },
      {
        id: 'main',
        shots: [
          {
            id: 'S1',
            kind: 'footage_with_overlay',
            assetIds: ['clip-a'],
            assetInFrame: s(4),
            duration: { frames: s(8) },
            animation: move,
            transitionIn: fade,
            overlays: [
              {
                style: 'info_box',
                text: 'Warm water feeds the storm',
                startFrame: s(1),
                endFrame: s(5),
              },
            ],
          },
          { id: 'S2', kind: 'infographic', duration: { frames: s(6) }, animation: move },
          {
            id: 'S3',
            kind: 'footage_fullscreen',
            assetIds: ['clip-b'],
            assetInFrame: s(4),
            duration: { frames: s(8) },
            animation: move,
          },
          {
            id: 'S4',
            kind: 'breathing_video',
            assetIds: ['clip-c'],
            assetInFrame: s(4),
            duration: { frames: s(3) },
          },
          {
            id: 'S5',
            kind: 'footage_fullscreen',
            assetIds: ['clip-a'],
            assetInFrame: s(20),
            duration: { frames: s(8) },
            animation: move,
          },
        ],
        narration: [
          {
            text: 'Warm water feeds every hurricane over the open ocean.',
            startFrame: s(0.5),
            endFrame: s(6),
          },
          { text: 'The air rises and turns.', startFrame: s(14.5), endFrame: s(19) },
        ],
      },
      {
        id: 'outro',
        shots: [
          {
            id: 'O',
            kind: 'brand_outro',
            assetIds: ['brand-outro'],
            duration: { frames: s(3) },
            transitionIn: fade,
          },
        ],
        narration: [],
      },
    ],
  };
}
const main = (doc) => doc.scenes[1];
const codes = (doc, options) => lintScene(doc, options).findings.map((f) => f.code);

/** One bad timeline per rule: [rule, how to break the good film, options]. */
const BAD = [
  ['SCHEMA_INVALID', () => {}, { validate: () => ({ ok: false, errors: ['shots must add up'] }) }],
  [
    'FILM_DURATION_ABSURD',
    (d) => {
      main(d).shots.length = 1;
      main(d).narration = [];
    },
  ],
  [
    'SHOT_DURATION_ABSURD',
    (d) => {
      main(d).shots[1].duration.frames = 10;
    },
  ],
  [
    'EMPTY_SCENE',
    (d) => {
      d.scenes.splice(2, 0, { id: 'empty', shots: [], narration: [] });
    },
  ],
  [
    'EMPTY_SHOT',
    (d) => {
      main(d).shots[1].animation = { type: 'none' };
    },
  ],
  [
    'ASSET_SEGMENT_REUSED',
    (d) => {
      main(d).shots[4].assetInFrame = s(8);
    },
  ],
  ['ASSET_TOO_SHORT', () => {}, { assetSeconds: { 'clip-a': 20 } }],
  ['ASSET_TAIL', () => {}, { assetSeconds: { 'clip-a': 30 } }],
  [
    'ASSET_NO_SOURCE',
    (d) => {
      d.assets[1].sourceIds = [];
    },
  ],
  [
    'ASSET_NO_CREDIT',
    (d) => {
      d.assets[1].credit = ' ';
    },
  ],
  [
    'ASSET_RIGHTS',
    (d) => {
      d.assets[1].rightsStatus = 'pending';
    },
  ],
  [
    'NUMBER_WITHOUT_EVIDENCE',
    (d) => {
      main(d).shots[0].overlays[0].text = 'Water above 26 °C';
    },
  ],
  [
    'INFO_BOX_CONCURRENT',
    (d) => {
      main(d).shots[0].overlays.push({
        style: 'info_box',
        text: 'Air rises',
        startFrame: s(2),
        endFrame: s(6),
      });
    },
  ],
  [
    'ASSET_OPENING',
    (d) => {
      main(d).shots[2].assetInFrame = 0;
    },
  ],
  [
    'STATIC_SHOT',
    (d) => {
      delete main(d).shots[2].animation;
      main(d).shots[2].duration.frames = s(9);
      main(d).shots[4].duration.frames = s(7);
    },
  ],
  [
    'BLOCK_TOO_LONG',
    (d) => {
      main(d).shots[1].duration.frames = s(12);
      main(d).shots[4].duration.frames = s(2) + 1;
    },
  ],
  [
    'BLOCK_TOO_SHORT',
    (d) => {
      main(d).shots[3].duration.frames = s(1);
    },
  ],
  [
    'SAME_KIND_TWICE',
    (d) => {
      main(d).shots[3] = {
        ...main(d).shots[2],
        id: 'S3b',
        assetInFrame: s(14),
        duration: { frames: s(3) },
      };
    },
  ],
  [
    'SHARE_FOOTAGE_LOW',
    (d) => {
      for (const i of [0, 2, 4])
        Object.assign(main(d).shots[i], {
          kind: i === 2 ? 'map' : 'infographic',
          assetIds: i === 2 ? ['map-1'] : [],
        });
    },
  ],
  [
    'SHARE_GRAPHICS_HIGH',
    (d) => {
      Object.assign(main(d).shots[2], { kind: 'map', assetIds: ['map-1'] });
    },
  ],
  [
    'SHARE_TEXT_CARDS_HIGH',
    (d) => {
      Object.assign(main(d).shots[1], {
        kind: 'text_card',
        overlays: [{ style: 'title', text: 'Rising air', startFrame: 0, endFrame: s(5) }],
      });
    },
  ],
  [
    'TEXT_CARDS_IN_A_ROW',
    (d) => {
      const card = (id) => ({
        id,
        kind: 'text_card',
        duration: { frames: s(3) },
        overlays: [{ style: 'title', text: 'Air', startFrame: 0, endFrame: s(3) }],
      });
      main(d).shots.splice(1, 1, card('T1'), card('T2'));
    },
  ],
  [
    'OVERLAY_COVERAGE_HIGH',
    (d) => {
      for (const sh of main(d).shots)
        sh.overlays = [
          { style: 'lower_third', text: 'Atlantic', startFrame: 0, endFrame: sh.duration.frames },
        ];
    },
  ],
  [
    'INFO_BOX_WORDY',
    (d) => {
      main(d).shots[0].overlays[0] = {
        style: 'info_box',
        text: 'one two three four five six seven eight nine ten eleven twelve thirteen',
        startFrame: 0,
        endFrame: s(6),
      };
    },
  ],
  [
    'OVERLAY_TOO_SHORT',
    (d) => {
      main(d).shots[0].overlays[0].endFrame = s(2);
    },
  ],
  [
    'INFO_BOX_TOO_LONG',
    (d) => {
      main(d).shots[0].overlays[0].endFrame = s(7.5);
    },
  ],
  [
    'SPEECH_TOO_FAST',
    (d) => {
      main(d).narration[0].text =
        'Warm water feeds every single hurricane over the wide open tropical ocean all summer long, day and night, year after year.';
    },
  ],
  [
    'SPEECH_GAP_SHORT',
    (d) => {
      main(d).narration[1].startFrame = s(6.3);
    },
  ],
  [
    'CUT_MID_SENTENCE',
    (d) => {
      main(d).narration[0].endFrame = s(9);
    },
  ],
  [
    'SPEECH_IN_BREATH',
    (d) => {
      main(d).narration[1].endFrame = s(23);
    },
  ],
  ['BREATH_MISSING', () => {}, { breathGapSeconds: 10 }],
  [
    'BRAND_FRAME',
    (d) => {
      delete d.scenes[2].shots[0].transitionIn;
    },
  ],
  [
    'ZOOM_TOO_STRONG',
    (d) => {
      main(d).shots[0].animation = { type: 'zoom', fromScale: 1, toScale: 1.2 };
    },
  ],
];

test('the good film has no findings', () => {
  const result = lintScene(goodFilm());
  assert.deepEqual(result.findings, [], formatLintReport(result));
  assert.equal(result.ok, true);
  assert.equal(result.totalFrames, s(3 + 33 + 3));
});

test('every rule has a deliberately bad timeline', () => {
  assert.deepEqual(BAD.map(([code]) => code).sort(), Object.keys(LINT_RULES).sort());
});

for (const [code, breakIt, options] of BAD) {
  test(`bad timeline triggers ${code} (${LINT_RULES[code][0]})`, () => {
    const doc = goodFilm();
    breakIt(doc);
    const result = lintScene(doc, options);
    const hit = result.findings.find((f) => f.code === code);
    assert.ok(hit, `${code} expected\n${formatLintReport(result)}`);
    assert.equal(hit.severity, LINT_RULES[code][0]);
    assert.equal(result.ok, LINT_RULES[code][0] !== 'blocker');
    assert.match(
      formatLintReport(result),
      new RegExp(`059 SCENE LINT ${result.ok ? 'PASS' : 'FAIL'}`),
    );
  });
}

test('unclear rights block a publication but only warn for a private test', () => {
  const doc = goodFilm();
  doc.assets[0].rightsStatus = 'private_test_only';
  assert.equal(lintScene(doc).ok, true);
  const pub = lintScene(doc, { purpose: 'publication' });
  assert.equal(pub.ok, false);
  assert.equal(pub.findings[0].code, 'ASSET_RIGHTS');
});

test('different clips in a row are fine, moving footage may run up to 20 s', () => {
  const doc = goodFilm();
  main(doc).shots[2].duration.frames = s(19);
  main(doc).shots[4].duration.frames = s(8);
  assert.ok(!codes(doc).includes('SAME_KIND_TWICE'));
  assert.ok(!codes(doc).includes('BLOCK_TOO_LONG'));
});

test('a cut at a sentence pause is not a cut mid-sentence', () => {
  const doc = goodFilm();
  main(doc).narration[0].endFrame = s(9);
  const cut = s(3 + 8);
  assert.ok(codes(doc).includes('CUT_MID_SENTENCE'));
  assert.ok(!codes(doc, { sentencePauses: [cut + 5] }).includes('CUT_MID_SENTENCE'));
  const timing = { chapters: [{ paragraphs: [{ sentencePauseFrames: [cut] }] }] };
  assert.deepEqual(sentencePausesFromTiming(timing), [cut]);
});

test('the hurricane film v2g has no blockers', async () => {
  const { validateSceneDocument } = await import('../../core/dist/scene-schema/v1.js');
  const { SOURCE_SECONDS } = await import('../../../scripts/build-scene-063.mjs');
  const doc = JSON.parse(
    readFileSync(
      new URL('../../../docs/film/hurricanes-9min-v2g.scene.json', import.meta.url),
      'utf8',
    ),
  );
  const timing = JSON.parse(
    readFileSync(
      new URL('../../../docs/film/hurricanes-9min-v2g.narration-timing.json', import.meta.url),
      'utf8',
    ),
  );
  const result = lintScene(doc, {
    validate: validateSceneDocument,
    assetSeconds: SOURCE_SECONDS,
    sentencePauses: sentencePausesFromTiming(timing),
  });
  assert.equal(result.blockers, 0, formatLintReport(result));
  // Private test film: rights are still open, which only blocks publication.
  assert.equal(lintScene(doc, { purpose: 'publication', assetSeconds: SOURCE_SECONDS }).ok, false);
});
