// Roadmap 058 acceptance: texts do not cover important image elements and stay readable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSceneDocument } from '../../core/dist/scene-schema/v1.js';
import { overlaySvg } from '../../../scripts/scene-render-v1-plan.mjs';
import {
  checkTextGraphics,
  contrastRatio,
  overlayArea,
  shortInsert,
  textWidth,
  worstContrast,
  STYLES,
  TEXT_RULES,
  MIN_CONTRAST,
} from './text-graphics.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const v2g = validateSceneDocument(read('docs/film/hurricanes-9min-v2g.scene.json')).document;
const regions = read('docs/film/protected-regions-058.json').regions;

/** One footage shot with the given overlays, followed by a crossfade. */
function film(overlays, { frames = 300, kind = 'footage_with_overlay', next = 12 } = {}) {
  const doc = structuredClone(v2g);
  const shot = doc.scenes.flatMap((s) => s.shots).find((s) => s.kind === 'footage_with_overlay');
  doc.scenes = [
    {
      id: 'x',
      beat: 'context',
      title: 'x',
      shots: [
        { ...shot, id: 'T1', kind, duration: { frames }, overlays },
        { ...shot, id: 'T2', overlays: [], transitionIn: { type: 'crossfade', frames: next } },
      ],
    },
  ];
  return doc;
}
const ov = (style, text, startFrame = 30, endFrame = 150) => ({
  style,
  text,
  startFrame,
  endFrame,
  sourceIds: [],
  dataRefIds: [],
});
const rules = (doc, opts) => checkTextGraphics(doc, opts).map((f) => f.rule);

test('style table mirrors the renderer (geometry, size, colours)', () => {
  for (const [style, st] of Object.entries(STYLES)) {
    const text = 'Hurricane Ida 2021 · NASA/JAXA GPM';
    const svg = overlaySvg(ov(style, text));
    const t = st.text;
    assert.match(
      svg,
      new RegExp(`<text x="${t.x}" y="${t.baseline}"[^>]*font-size="${t.size}"`),
      style,
    );
    assert.ok(svg.includes(`fill="${st.fill}"`), `${style} fill`);
    if (st.box) {
      const b = st.box(text);
      assert.ok(
        svg.includes(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"`),
        `${style} box`,
      );
      assert.ok(
        svg.includes(`fill="${st.background.color}" opacity="${st.background.opacity}"`),
        `${style} background`,
      );
    } else {
      assert.ok(
        svg.includes(`stroke="${st.halo.color}" stroke-width="${st.halo.width}"`),
        `${style} halo`,
      );
    }
    assert.equal(t.bold, svg.includes('font-weight="bold"'), `${style} weight`);
  }
});

test('text width uses real DejaVu metrics (rsvg-measured within a few px, never under)', () => {
  // Measured with rsvg-convert at 40 px: ink 136–907 px for this string (x = 132).
  const w = textWidth('Hurricanes form above ≈ 27 °C (80 °F)', 40);
  assert.ok(w >= 907 - 132 && w <= 907 - 132 + 10, `${w}`);
  assert.ok(textWidth('WWW', 40) > textWidth('iii', 40) * 2);
  assert.ok(textWidth('A', 40, true) > textWidth('A', 40));
});

test('every style keeps ≥ 4.5:1 contrast over white and black footage', () => {
  for (const s of Object.keys(STYLES))
    assert.ok(worstContrast(s) >= MIN_CONTRAST, `${s}: ${worstContrast(s)}`);
  assert.ok(Math.abs(contrastRatio([255, 255, 255], [0, 0, 0]) - 21) < 1e-9);
});

test('the accepted hurricane film has no text blockers', () => {
  const f = checkTextGraphics(v2g, { protectedRegions: regions });
  assert.deepEqual(
    f.filter((x) => x.severity === 'blocker'),
    [],
  );
});

test('each rule fires on a bad fixture', () => {
  const long =
    'This information box text is far too long to fit in one line of the box at forty pixels';
  assert.ok(rules(film([ov('info_box', long)])).includes('TEXT_OVERFLOW'));
  assert.ok(
    rules(
      film([ov('title', 'An extremely long title that runs over the safe area edge of the frame')]),
    ).includes('TEXT_SAFE_AREA'),
  );
  assert.ok(
    rules(film([ov('info_box', 'Short fact'), ov('lower_third', 'Place name', 100, 200)])).includes(
      'TEXT_OVERLAP',
    ),
  );
  assert.ok(
    !rules(
      film([ov('info_box', 'Short fact', 30, 100), ov('lower_third', 'Place name', 110, 200)]),
    ).includes('TEXT_OVERLAP'),
    'sequential is fine',
  );
  assert.ok(
    rules(film([ov('info_box', 'Five words need more time', 30, 60)])).includes('TEXT_READ_TIME'),
  );
  assert.ok(rules(film([ov('lower_third', 'La Paz', 200, 299)])).includes('TEXT_IN_TRANSITION'));
  const prot = {
    protectedRegions: {
      [film([]).scenes[0].shots[0].assetIds[0]]: [
        { x: 0, y: 0.7, w: 0.4, h: 0.3, label: 'burned-in date' },
      ],
    },
  };
  assert.ok(rules(film([ov('lower_third', 'La Paz')]), prot).includes('TEXT_PROTECTED'));
  // A box in the central subject zone (simulated by a taller box style) is flagged.
  const saved = STYLES.lower_third.box;
  STYLES.lower_third.box = () => ({ x: 600, y: 400, w: 600, h: 96 });
  try {
    assert.ok(rules(film([ov('lower_third', 'La Paz')])).includes('TEXT_SUBJECT'));
  } finally {
    STYLES.lower_third.box = saved;
  }
  const size = STYLES.source_credit.text.size;
  STYLES.source_credit.text.size = 20;
  try {
    assert.ok(rules(film([ov('source_credit', 'NASA SVS')])).includes('TEXT_TOO_SMALL'));
  } finally {
    STYLES.source_credit.text.size = size;
  }
  const op = STYLES.info_box.background.opacity;
  STYLES.info_box.background.opacity = 0.3;
  try {
    assert.ok(rules(film([ov('info_box', 'Short fact')])).includes('TEXT_CONTRAST'));
  } finally {
    STYLES.info_box.background.opacity = op;
  }
  assert.equal(Object.keys(TEXT_RULES).length, 9);
});

test('short inserts: place, institution, year and key value with DataRef', () => {
  const polo = v2g.dataRefs.find((d) => d.id === 'polo-plus-90kt');
  assert.deepEqual(
    shortInsert('key_value', 'Polo: +90 kt in 24 h', {
      startFrame: 30,
      endFrame: 150,
      dataRef: polo,
    }),
    {
      style: 'info_box',
      text: 'Polo: +90 kt in 24 h',
      startFrame: 30,
      endFrame: 150,
      sourceIds: ['nasa-polo'],
      dataRefIds: ['polo-plus-90kt'],
    },
  );
  assert.throws(
    () => shortInsert('key_value', 'Polo: +80 kt', { startFrame: 0, endFrame: 60, dataRef: polo }),
    /must show 90 kt/,
  );
  assert.equal(
    shortInsert('place', 'La Paz, Baja California Sur', {
      startFrame: 0,
      endFrame: 60,
      sourceIds: ['nasa-svs-5681'],
    }).style,
    'lower_third',
  );
  assert.equal(
    shortInsert('institution', 'NOAA National Hurricane Center', {
      startFrame: 0,
      endFrame: 60,
      sourceIds: ['nasa-polo'],
    }).style,
    'lower_third',
  );
  assert.throws(
    () => shortInsert('year', '26', { startFrame: 0, endFrame: 60, sourceIds: ['x'] }),
    /YYYY/,
  );
  assert.throws(
    () =>
      shortInsert('place', 'A place name that is much too long for a lower third', {
        startFrame: 0,
        endFrame: 60,
        sourceIds: ['x'],
      }),
    /longer than 36/,
  );
  assert.throws(
    () => shortInsert('place', 'La Paz', { startFrame: 0, endFrame: 60 }),
    /needs a source/,
  );
  // Generated inserts pass the checks inside a real shot.
  const ins = shortInsert('year', '2026', {
    startFrame: 30,
    endFrame: 120,
    sourceIds: ['noaa-2026-wrapup'],
  });
  assert.deepEqual(rules(film([ins])), []);
  assert.ok(overlayArea(ins).w <= 1100);
});
