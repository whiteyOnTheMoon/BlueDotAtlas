// Roadmap 058: short text graphics (place/institution names, years, key values) and
// automatic safe-area, contrast, overlap and readability checks for every overlay of a
// scene document.
//
// Geometry and colours mirror `overlaySvg` in scripts/scene-render-v1-plan.mjs; the test
// parses the renderer's SVG to make sure both stay in sync.

import { ADVANCE, CHARS } from './dejavu-metrics.mjs';

export const W = 1920;
export const H = 1080;
export const FPS = 30;

/** Graphics-safe area: 5 % on every side (EBU R 95). Descenders and outline halos may reach into the margin. */
export const SAFE = { left: 96, right: W - 96, top: 54, bottom: H - 54 };
/** Central subject zone of footage (storm, eye, satellite view): only titles may cover it. */
export const SUBJECT_ZONE = { x: 0.2 * W, y: 0.15 * H, w: 0.6 * W, h: 0.53 * H };
export const MIN_CONTRAST = 4.5; // WCAG 2.x AA for normal text
export const MIN_FONT_PX = 28; // at 1080p
export const READING_WPS = 3; // words per second a viewer can read alongside narration
export const MIN_VISIBLE_S = 1.5;

/** Renderer styles (scene-render-v1-plan.mjs `overlaySvg`). */
export const STYLES = {
  info_box: {
    box: (text) => ({ x: 96, y: 760, w: Math.min(1500, 120 + text.length * 21), h: 124 }),
    text: { x: 132, baseline: 836, size: 40, bold: false, anchor: 'start' },
    padRight: 24,
    fill: '#f2f9ff',
    background: { color: '#021934', opacity: 0.82 },
  },
  lower_third: {
    box: () => ({ x: 96, y: 860, w: 1100, h: 96 }),
    text: { x: 128, baseline: 922, size: 38, bold: false, anchor: 'start' },
    padRight: 24,
    fill: '#f2f9ff',
    background: { color: '#021934', opacity: 0.8 },
  },
  source_credit: {
    box: null,
    text: { x: 1824, baseline: 1020, size: 28, bold: false, anchor: 'end' },
    fill: '#f2f9ff',
    opacity: 0.9,
    halo: { color: '#021934', width: 5 },
  },
  title: {
    box: null,
    text: { x: 960, baseline: 560, size: 76, bold: true, anchor: 'middle' },
    fill: '#f2f9ff',
    halo: { color: '#021934', width: 8 },
  },
};

const WIDEST = Math.max(...ADVANCE.bold);
/** Rendered text width in px (DejaVu Sans advance widths, no kerning). */
export function textWidth(text, size, bold = false) {
  const table = ADVANCE[bold ? 'bold' : 'regular'];
  let units = 0;
  for (const ch of text) {
    const i = CHARS.indexOf(ch);
    units += i >= 0 ? table[i] : WIDEST;
  }
  return (units * size) / 1000;
}

/** Ink box of the overlay text (cap height above, baseline below), optionally with its halo. */
export function textBox(overlay, { halo: withHalo = true } = {}) {
  const st = STYLES[overlay.style];
  const t = st.text;
  const w = textWidth(overlay.text, t.size, t.bold);
  const x = t.anchor === 'end' ? t.x - w : t.anchor === 'middle' ? t.x - w / 2 : t.x;
  const halo = st.halo && withHalo ? st.halo.width / 2 : 0;
  return {
    x: x - halo,
    y: t.baseline - 0.73 * t.size - halo,
    w: w + 2 * halo,
    h: 0.73 * t.size + 2 * halo,
  };
}

/** Area the overlay covers on screen (its box, or the text with halo). */
export function overlayArea(overlay) {
  const st = STYLES[overlay.style];
  return st.box ? st.box(overlay.text) : textBox(overlay);
}

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const lin = (v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const luminance = (rgb) =>
  0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
export const contrastRatio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const blend = (top, bottom, alpha) => top.map((c, i) => c * alpha + bottom[i] * (1 - alpha));

/**
 * Worst-case contrast of an overlay style against any footage: the box (or halo) is
 * composited over pure white and over pure black, and the text over that result.
 */
export function worstContrast(style) {
  const st = STYLES[style];
  const backs = [
    [255, 255, 255],
    [0, 0, 0],
  ];
  const behind = st.background
    ? backs.map((b) => blend(hex(st.background.color), b, st.background.opacity))
    : backs.map(() => hex(st.halo.color)); // opaque halo directly behind every glyph
  return Math.min(
    ...behind.map((bg) => contrastRatio(blend(hex(st.fill), bg, st.opacity ?? 1), bg)),
  );
}

const intersects = (a, b, margin = 0) =>
  a.x < b.x + b.w + margin &&
  b.x < a.x + a.w + margin &&
  a.y < b.y + b.h + margin &&
  b.y < a.y + a.h + margin;
const words = (s) => s.split(/\s+/).filter(Boolean).length;

export const TEXT_RULES = {
  TEXT_SAFE_AREA: 'Text and boxes stay inside the 5 % graphics-safe area',
  TEXT_OVERFLOW: 'Text fits inside its box (one line, with padding)',
  TEXT_CONTRAST: `Worst-case contrast ≥ ${MIN_CONTRAST}:1 over white and black footage`,
  TEXT_TOO_SMALL: `Font size ≥ ${MIN_FONT_PX} px at 1080p`,
  TEXT_OVERLAP: 'Overlays visible at the same time do not overlap (8 px gap)',
  TEXT_SUBJECT: 'Only titles cover the central subject zone of footage',
  TEXT_PROTECTED: 'No overlay covers a declared important image region of its clip',
  TEXT_READ_TIME: `Visible ≥ max(${MIN_VISIBLE_S} s, words / ${READING_WPS} + 0.5 s)`,
  TEXT_IN_TRANSITION: 'Overlay ends before the outgoing transition starts (not cross-faded away)',
};
/** Rules that block a render; the rest are warnings. */
export const TEXT_BLOCKERS = new Set([
  'TEXT_SAFE_AREA',
  'TEXT_OVERFLOW',
  'TEXT_CONTRAST',
  'TEXT_TOO_SMALL',
  'TEXT_OVERLAP',
  'TEXT_PROTECTED',
]);

/**
 * Checks every overlay of a parsed scene document.
 * @param doc parsed SceneDocumentV1 (defaults applied)
 * @param opts.protectedRegions { [assetId]: [{ x, y, w, h, label }] } in 0..1 frame units
 */
export function checkTextGraphics(doc, { protectedRegions = {} } = {}) {
  const findings = [];
  const add = (rule, shot, overlay, detail) =>
    findings.push({
      rule,
      severity: TEXT_BLOCKERS.has(rule) ? 'blocker' : 'warning',
      shot: shot.id,
      text: overlay?.text,
      detail,
    });
  const contrast = Object.fromEntries(Object.keys(STYLES).map((s) => [s, worstContrast(s)]));
  const shots = doc.scenes.flatMap((s) => s.shots);
  shots.forEach((shot, si) => {
    const frames = shot.duration.frames;
    const outFrames = shots[si + 1]?.transitionIn?.frames ?? 0;
    const regions = (shot.assetIds ?? []).flatMap((id) =>
      (protectedRegions[id] ?? []).map((r) => ({ ...r, assetId: id })),
    );
    const ovs = shot.overlays ?? [];
    ovs.forEach((o, i) => {
      const st = STYLES[o.style];
      const area = overlayArea(o);
      const ink = textBox(o);
      // Safe area is measured on the glyphs; a thin outline halo may touch the margin.
      for (const b of [st.box ? area : textBox(o, { halo: false }), textBox(o, { halo: false })]) {
        if (
          b.x < SAFE.left ||
          b.x + b.w > SAFE.right ||
          b.y < SAFE.top ||
          b.y + b.h > SAFE.bottom
        ) {
          add(
            'TEXT_SAFE_AREA',
            shot,
            o,
            `box x ${Math.round(b.x)}–${Math.round(b.x + b.w)}, y ${Math.round(b.y)}–${Math.round(b.y + b.h)}`,
          );
          break;
        }
      }
      if (st.box && ink.x + ink.w > area.x + area.w - st.padRight)
        add(
          'TEXT_OVERFLOW',
          shot,
          o,
          `text ${Math.round(ink.w)} px in a ${Math.round(area.w)} px box`,
        );
      if (contrast[o.style] < MIN_CONTRAST)
        add('TEXT_CONTRAST', shot, o, `${contrast[o.style].toFixed(2)}:1`);
      if (st.text.size < MIN_FONT_PX) add('TEXT_TOO_SMALL', shot, o, `${st.text.size} px`);
      if (o.style !== 'title' && shot.kind !== 'infographic' && shot.kind !== 'text_card') {
        const z = SUBJECT_ZONE;
        if (intersects(area, z)) add('TEXT_SUBJECT', shot, o, 'covers the central subject zone');
      }
      for (const r of regions) {
        const px = { x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H };
        if (intersects(area, px))
          add('TEXT_PROTECTED', shot, o, `covers "${r.label}" of ${r.assetId}`);
      }
      const visible = (o.endFrame - o.startFrame) / FPS;
      const need = Math.max(MIN_VISIBLE_S, words(o.text) / READING_WPS + 0.5);
      if (visible + 1e-9 < need)
        add(
          'TEXT_READ_TIME',
          shot,
          o,
          `${visible.toFixed(2)} s visible, ${need.toFixed(2)} s needed`,
        );
      if (outFrames && o.endFrame > frames - outFrames)
        add(
          'TEXT_IN_TRANSITION',
          shot,
          o,
          `ends at ${o.endFrame}, transition starts at ${frames - outFrames}`,
        );
      ovs.slice(i + 1).forEach((p) => {
        if (
          o.startFrame < p.endFrame &&
          p.startFrame < o.endFrame &&
          intersects(area, overlayArea(p), 8)
        )
          add('TEXT_OVERLAP', shot, o, `overlaps "${p.text}"`);
      });
    });
  });
  return findings;
}

const KIND_LIMITS = { place: 36, institution: 48, year: 9, key_value: 32 };
/**
 * Builds a short insert as a schema overlay:
 *  - place / institution / year → lower_third; key_value → info_box with a DataRef.
 * Refuses texts that are too long and key values that do not show their DataRef's
 * value and unit.
 */
export function shortInsert(kind, text, { startFrame, endFrame, sourceIds = [], dataRef } = {}) {
  if (!(kind in KIND_LIMITS)) throw new Error(`unknown insert kind ${kind}`);
  const t = text.trim();
  if (!t) throw new Error('insert text is empty');
  if (t.length > KIND_LIMITS[kind])
    throw new Error(`${kind} insert "${t}" is longer than ${KIND_LIMITS[kind]} characters`);
  if (kind === 'year' && !/^\d{4}(–\d{4})?$/.test(t))
    throw new Error(`year insert must be YYYY or YYYY–YYYY, got "${t}"`);
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || endFrame <= startFrame)
    throw new Error('insert needs startFrame < endFrame');
  if (kind === 'key_value') {
    if (!dataRef) throw new Error('key_value insert needs its DataRef');
    const shown = String(dataRef.value);
    if (!t.includes(shown) || (dataRef.unit && !t.includes(dataRef.unit)))
      throw new Error(`key_value insert "${t}" must show ${shown} ${dataRef.unit ?? ''}`.trim());
    return {
      style: 'info_box',
      text: t,
      startFrame,
      endFrame,
      sourceIds: [dataRef.sourceId],
      dataRefIds: [dataRef.id],
    };
  }
  if (!sourceIds.length) throw new Error(`${kind} insert needs a source`);
  return { style: 'lower_third', text: t, startFrame, endFrame, sourceIds, dataRefIds: [] };
}

export function formatTextReport(findings) {
  const b = findings.filter((f) => f.severity === 'blocker');
  const lines = [`text graphics: ${b.length} blocker(s), ${findings.length - b.length} warning(s)`];
  for (const f of findings)
    lines.push(
      `  ${f.severity === 'blocker' ? 'BLOCK' : 'warn '} ${f.rule} ${f.shot} "${f.text}" – ${f.detail}`,
    );
  return lines.join('\n');
}
