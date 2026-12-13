// Roadmap 059: Scene-Director QA linter. Pure function over a Scene document V1 (049).
// Finds what makes a film look wrong or unpublishable before anything is rendered:
// static stretches, reused asset segments, missing sources/licences, absurd durations,
// empty shots, too much text. Blockers stop a render or publication; warnings go to review.
// Thresholds follow the story rules V1 (docs/video/scene-director-rules.md) and the 063 rules.

export const FPS = 30;
const sec = (frames) => frames / FPS;
const fmt = (frames) => sec(frames).toFixed(1) + ' s';

/** Every rule the linter knows: stable code → severity and short description (docs + tests). */
export const LINT_RULES = Object.freeze({
  SCHEMA_INVALID: ['blocker', 'Scene document violates the V1 contract (049)'],
  FILM_DURATION_ABSURD: ['blocker', 'Film shorter than 20 s or longer than 15 min'],
  SHOT_DURATION_ABSURD: ['blocker', 'Shot shorter than 0.5 s or longer than 60 s'],
  EMPTY_SCENE: ['blocker', 'Scene without shots'],
  EMPTY_SHOT: ['blocker', 'Shot shows nothing (no asset, no overlay, no animation)'],
  ASSET_SEGMENT_REUSED: ['blocker', 'The same part of an asset appears twice'],
  ASSET_TOO_SHORT: ['blocker', 'Shot runs past the end of its asset'],
  ASSET_TAIL: ['blocker', 'Shot reaches into the last 3 s of a clip (end cards, logos)'],
  ASSET_NO_SOURCE: ['blocker', 'Asset without source reference'],
  ASSET_NO_CREDIT: ['blocker', 'Asset without credit/licence line'],
  ASSET_RIGHTS: ['warning', 'Asset rights not cleared (blocker for publication)'],
  NUMBER_WITHOUT_EVIDENCE: [
    'blocker',
    'Number in an info box or title without data or source reference',
  ],
  INFO_BOX_CONCURRENT: ['blocker', 'More than one info box visible at the same time'],
  ASSET_OPENING: ['warning', 'Clip used from its first 3 s (title cards, fades)'],
  STATIC_SHOT: ['warning', 'Long shot without camera or diagram movement'],
  BLOCK_TOO_LONG: ['warning', 'Shot longer than the story-rule maximum for its kind'],
  BLOCK_TOO_SHORT: ['warning', 'Shot shorter than the story-rule minimum for its kind'],
  SAME_KIND_TWICE: ['warning', 'Two graphics of the same kind, or the same clip, twice in a row'],
  SHARE_FOOTAGE_LOW: ['warning', 'Less than 50 % real footage'],
  SHARE_GRAPHICS_HIGH: ['warning', 'More than 30 % infographics and maps'],
  SHARE_TEXT_CARDS_HIGH: ['warning', 'More than 8 % text cards'],
  TEXT_CARDS_IN_A_ROW: ['warning', 'Two or more text cards in a row'],
  OVERLAY_COVERAGE_HIGH: ['warning', 'Text overlays visible during more than 60 % of the film'],
  INFO_BOX_WORDY: ['warning', 'Info box with more than 12 words'],
  OVERLAY_TOO_SHORT: ['warning', 'Overlay visible shorter than its reading time'],
  INFO_BOX_TOO_LONG: ['warning', 'Info box visible longer than 6 s'],
  SPEECH_TOO_FAST: ['warning', 'Speech faster than 2.3 words per second on average'],
  SPEECH_GAP_SHORT: ['warning', 'Less than 0.6 s between two sentences'],
  CUT_MID_SENTENCE: ['warning', 'Cut in the middle of a spoken sentence'],
  SPEECH_IN_BREATH: ['warning', 'Speech during a breathing shot'],
  BREATH_MISSING: ['warning', 'More than 90 s of content without a breathing shot'],
  BRAND_FRAME: ['warning', 'Brand intro/outro missing or not joined with a 9-frame crossfade'],
  ZOOM_TOO_STRONG: ['warning', 'Camera zoom over 8 % within one shot'],
});

/** Story rules V1, section 2: block lengths per shot kind (seconds). */
export const BLOCK_SECONDS = Object.freeze({
  footage_fullscreen: [3, 12],
  footage_with_overlay: [3, 12],
  breathing_video: [2, 4],
  infographic: [4, 10],
  map: [4, 10],
  text_card: [2, 5],
});
const FOOTAGE = new Set(['footage_fullscreen', 'footage_with_overlay', 'breathing_video']);
const NEEDS_ASSET = new Set([...FOOTAGE, 'map']);
const BRAND = new Set(['brand_intro', 'brand_outro']);
const TAIL_GUARD_FRAMES = 3 * FPS;
/** Story-rule lengths are guide values: 0.5 s tolerance before a warning. */
const TOLERANCE_FRAMES = 15;
/** Footage with visible camera movement may run longer (story rules V1, section 2). */
const MOVING_FOOTAGE_MAX_SECONDS = 20;
const GRAPHICS = new Set(['infographic', 'map', 'text_card']);
const MIN_IN_FRAMES = 3 * FPS;
const words = (text) => (String(text).trim().match(/\S+/g) ?? []).length;
const isBrandAsset = (id) => String(id).startsWith('brand-');

/**
 * @param {any} doc Scene document V1
 * @param {{ purpose?: 'private_test' | 'publication', assetSeconds?: Record<string, number>,
 *   validate?: (doc: any) => { ok: boolean, errors?: string[] }, breathGapSeconds?: number,
 *   sentencePauses?: number[] }} [options]
 *   assetSeconds: real clip lengths (enables ASSET_TOO_SHORT / ASSET_TAIL);
 *   validate: the 049 contract validator (enables SCHEMA_INVALID);
 *   sentencePauses: absolute frames of pauses between sentences (see sentencePausesFromTiming).
 */
export function lintScene(doc, options = {}) {
  const purpose = options.purpose ?? 'private_test';
  const assetSeconds = options.assetSeconds ?? {};
  const breathGap = (options.breathGapSeconds ?? 90) * FPS;
  const findings = [];
  const add = (code, path, message) => {
    const rule = LINT_RULES[code];
    if (!rule) throw new Error('unknown lint code ' + code);
    let severity = rule[0];
    if (code === 'ASSET_RIGHTS' && purpose === 'publication') severity = 'blocker';
    findings.push({ code, severity, path, message });
  };

  if (options.validate) {
    const result = options.validate(doc);
    if (!result.ok)
      for (const e of result.errors ?? ['invalid']) add('SCHEMA_INVALID', 'document', e);
  }
  const scenes = Array.isArray(doc?.scenes) ? doc.scenes : [];
  const assets = new Map((doc?.assets ?? []).map((a) => [a.id, a]));

  // Flatten shots and narration onto one absolute frame axis.
  const shots = [];
  const speech = [];
  let cursor = 0;
  scenes.forEach((scene, si) => {
    const sceneStart = cursor;
    if (!Array.isArray(scene.shots) || scene.shots.length === 0) {
      add('EMPTY_SCENE', `scenes.${si}`, `Scene ${scene.id ?? si} has no shots`);
    }
    (scene.shots ?? []).forEach((shot, hi) => {
      const frames = shot?.duration?.frames ?? 0;
      shots.push({
        shot,
        scene,
        path: `scenes.${si}.shots.${hi}`,
        start: cursor,
        end: cursor + frames,
        frames,
      });
      cursor += frames;
    });
    (scene.narration ?? []).forEach((n, ni) => {
      speech.push({
        ...n,
        path: `scenes.${si}.narration.${ni}`,
        start: sceneStart + n.startFrame,
        end: sceneStart + n.endFrame,
      });
    });
  });
  const total = cursor;
  speech.sort((a, b) => a.start - b.start);

  if (total < 20 * FPS || total > 15 * 60 * FPS) {
    add('FILM_DURATION_ABSURD', 'durationFrames', `Film is ${fmt(total)} long`);
  }

  // Assets: sources, credits, rights.
  const used = new Set(shots.flatMap((s) => s.shot.assetIds ?? []));
  for (const id of used) {
    const asset = assets.get(id);
    if (!asset || isBrandAsset(id)) continue;
    if (!asset.sourceIds?.length) add('ASSET_NO_SOURCE', `assets.${id}`, `${id} has no source`);
    if (!asset.credit?.trim())
      add('ASSET_NO_CREDIT', `assets.${id}`, `${id} has no credit/licence line`);
    if (asset.rightsStatus !== 'cleared')
      add('ASSET_RIGHTS', `assets.${id}`, `${id} rights are "${asset.rightsStatus}"`);
  }

  // Per shot.
  const segments = new Map();
  let infoCovered = 0;
  const overlayFrames = new Uint8Array(total || 1);
  for (const { shot, path, start, frames } of shots) {
    const kind = shot.kind;
    const id = shot.id ?? path;
    const brand = BRAND.has(kind);
    if (!brand && (frames < 15 || frames > 60 * FPS))
      add('SHOT_DURATION_ABSURD', path, `${id} (${kind}) is ${fmt(frames)}`);
    const overlays = shot.overlays ?? [];
    const animated = shot.animation && shot.animation.type !== 'none';
    if (NEEDS_ASSET.has(kind) && !(shot.assetIds ?? []).length)
      add('EMPTY_SHOT', path, `${id} (${kind}) has no asset`);
    if (kind === 'infographic' && overlays.length === 0 && !animated)
      add('EMPTY_SHOT', path, `${id} infographic has no content and no animation`);
    if (kind === 'text_card' && overlays.length === 0)
      add('EMPTY_SHOT', path, `${id} text card has no text`);

    // Block lengths and static time.
    const limits = BLOCK_SECONDS[kind];
    if (limits && frames >= 15 && frames <= 60 * FPS) {
      const max =
        FOOTAGE.has(kind) && kind !== 'breathing_video' && animated
          ? MOVING_FOOTAGE_MAX_SECONDS
          : limits[1];
      if (frames > max * FPS + TOLERANCE_FRAMES)
        add('BLOCK_TOO_LONG', path, `${id} (${kind}) ${fmt(frames)} > ${max} s`);
      if (frames < limits[0] * FPS - TOLERANCE_FRAMES)
        add('BLOCK_TOO_SHORT', path, `${id} (${kind}) ${fmt(frames)} < ${limits[0]} s`);
    }
    const staticLimit = kind === 'infographic' ? 10 : 8;
    if (
      (FOOTAGE.has(kind) || kind === 'map' || kind === 'infographic') &&
      kind !== 'breathing_video' &&
      !animated &&
      frames > staticLimit * FPS
    ) {
      add('STATIC_SHOT', path, `${id} (${kind}) stands still for ${fmt(frames)}`);
    }
    if (animated && shot.animation.fromScale > 0) {
      const ratio =
        Math.max(shot.animation.toScale, shot.animation.fromScale) /
        Math.min(shot.animation.toScale, shot.animation.fromScale);
      if (ratio > 1.08 + 1e-9)
        add('ZOOM_TOO_STRONG', path, `${id} zooms ${((ratio - 1) * 100).toFixed(0)} %`);
    }

    // Asset segments: reuse, clip opening, clip end.
    for (const assetId of shot.assetIds ?? []) {
      if (isBrandAsset(assetId)) continue;
      const from = shot.assetInFrame ?? 0;
      const to = from + frames;
      const list = segments.get(assetId) ?? [];
      for (const other of list) {
        if (from < other.to && other.from < to) {
          add(
            'ASSET_SEGMENT_REUSED',
            path,
            `${id} reuses ${assetId} ${fmt(Math.max(from, other.from))}–${fmt(Math.min(to, other.to))}, already shown in ${other.id}`,
          );
        }
      }
      list.push({ from, to, id });
      segments.set(assetId, list);
      if (FOOTAGE.has(kind) && from < MIN_IN_FRAMES)
        add('ASSET_OPENING', path, `${id} starts ${assetId} at ${fmt(from)}`);
      const length = assetSeconds[assetId];
      if (typeof length === 'number') {
        const have = Math.round(length * FPS);
        if (to > have)
          add(
            'ASSET_TOO_SHORT',
            path,
            `${id} needs ${assetId} until ${fmt(to)}, clip is ${length} s`,
          );
        else if (to > have - TAIL_GUARD_FRAMES)
          add(
            'ASSET_TAIL',
            path,
            `${id} uses ${assetId} until ${fmt(to)}, last 3 s start at ${fmt(have - TAIL_GUARD_FRAMES)}`,
          );
      }
    }

    // Overlays: evidence, concurrency, length, reading time, coverage.
    const infoBoxes = [];
    overlays.forEach((o, oi) => {
      const opath = `${path}.overlays.${oi}`;
      const visible = o.endFrame - o.startFrame;
      for (let f = start + o.startFrame; f < Math.min(total, start + o.endFrame); f++)
        overlayFrames[f] = 1;
      const n = words(o.text);
      if (
        (o.style === 'info_box' || o.style === 'title') &&
        /\d/.test(o.text) &&
        !(o.dataRefIds ?? []).length &&
        !(o.sourceIds ?? []).length
      ) {
        add(
          'NUMBER_WITHOUT_EVIDENCE',
          opath,
          `"${o.text}" has a number but no data or source reference`,
        );
      }
      if (o.style === 'info_box') {
        infoBoxes.push(o);
        if (n > 12) add('INFO_BOX_WORDY', opath, `"${o.text}" has ${n} words`);
        if (visible > 6 * FPS)
          add('INFO_BOX_TOO_LONG', opath, `"${o.text}" visible ${fmt(visible)}`);
        infoCovered += visible;
      }
      const reading = Math.round((1 + 0.3 * n) * FPS);
      if (o.style !== 'source_credit' && visible < reading)
        add(
          'OVERLAY_TOO_SHORT',
          opath,
          `"${o.text}" visible ${fmt(visible)}, needs ${fmt(reading)}`,
        );
    });
    for (let i = 0; i < infoBoxes.length; i++) {
      for (let j = i + 1; j < infoBoxes.length; j++) {
        if (
          infoBoxes[i].startFrame < infoBoxes[j].endFrame &&
          infoBoxes[j].startFrame < infoBoxes[i].endFrame
        ) {
          add(
            'INFO_BOX_CONCURRENT',
            path,
            `${id}: "${infoBoxes[i].text}" and "${infoBoxes[j].text}" overlap`,
          );
        }
      }
    }
  }

  // Sequence: same kind twice, text cards in a row, brand frame.
  for (let i = 1; i < shots.length; i++) {
    const prev = shots[i - 1].shot;
    const shot = shots[i].shot;
    const a = prev.kind;
    const b = shot.kind;
    if (a === 'text_card' && b === 'text_card') {
      add('TEXT_CARDS_IN_A_ROW', shots[i].path, `${prev.id} and ${shot.id} are both text cards`);
    } else if (a === b && GRAPHICS.has(a)) {
      add('SAME_KIND_TWICE', shots[i].path, `${prev.id} → ${shot.id} are both ${a}`);
    } else if (
      FOOTAGE.has(a) &&
      FOOTAGE.has(b) &&
      !(a === 'footage_fullscreen' && b === 'footage_with_overlay')
    ) {
      // Different clips in a row are normal documentary cutting; the same clip again is not.
      const same = (prev.assetIds ?? []).find(
        (x) => !isBrandAsset(x) && (shot.assetIds ?? []).includes(x),
      );
      if (same)
        add('SAME_KIND_TWICE', shots[i].path, `${prev.id} → ${shot.id} show the same clip ${same}`);
    }
  }
  if (shots.length) {
    const first = shots[0].shot;
    const last = shots.at(-1).shot;
    const second = shots[1]?.shot;
    if (first.kind !== 'brand_intro')
      add('BRAND_FRAME', shots[0].path, 'Film does not start with the brand intro');
    else if (
      second &&
      !(second.transitionIn?.type === 'crossfade' && second.transitionIn.frames === 9)
    )
      add('BRAND_FRAME', shots[1].path, 'Intro → first shot is not a 9-frame crossfade');
    if (last.kind !== 'brand_outro')
      add('BRAND_FRAME', shots.at(-1).path, 'Film does not end with the brand outro');
    else if (!(last.transitionIn?.type === 'crossfade' && last.transitionIn.frames === 9))
      add('BRAND_FRAME', shots.at(-1).path, 'Last shot → outro is not a 9-frame crossfade');
  }

  // Shares of the content time (without brand frame).
  const content = shots.filter((s) => !BRAND.has(s.shot.kind));
  const contentFrames = content.reduce((n, s) => n + s.frames, 0);
  if (contentFrames > 0) {
    const share = (pred) =>
      content.filter((s) => pred(s.shot.kind)).reduce((n, s) => n + s.frames, 0) / contentFrames;
    const footage = share((k) => FOOTAGE.has(k));
    const graphics = share((k) => k === 'infographic' || k === 'map');
    const cards = share((k) => k === 'text_card');
    if (footage < 0.5)
      add(
        'SHARE_FOOTAGE_LOW',
        'scenes',
        `Footage is ${(footage * 100).toFixed(0)} % of the content`,
      );
    if (graphics > 0.3)
      add(
        'SHARE_GRAPHICS_HIGH',
        'scenes',
        `Infographics and maps are ${(graphics * 100).toFixed(0)} %`,
      );
    if (cards > 0.08)
      add('SHARE_TEXT_CARDS_HIGH', 'scenes', `Text cards are ${(cards * 100).toFixed(0)} %`);
    const covered = overlayFrames.reduce((n, v) => n + v, 0) / contentFrames;
    if (covered > 0.6)
      add(
        'OVERLAY_COVERAGE_HIGH',
        'scenes',
        `Text overlays visible ${(covered * 100).toFixed(0)} % of the content time`,
      );
  }

  // Breathing shots: longest stretch of content without one.
  let since = content[0]?.start ?? 0;
  for (const s of shots) {
    if (s.shot.kind === 'breathing_video' || BRAND.has(s.shot.kind)) {
      if (s.start - since > breathGap)
        add(
          'BREATH_MISSING',
          s.path,
          `${fmt(s.start - since)} without a breathing shot before ${s.shot.id}`,
        );
      since = s.end;
    }
  }

  // Speech: rate, gaps, cuts inside sentences, speech in breathing shots.
  const spoken = speech.reduce((n, s) => n + (s.end - s.start), 0);
  const wordCount = speech.reduce((n, s) => n + words(s.text), 0);
  if (spoken > 0 && wordCount / sec(spoken) > 2.3) {
    add('SPEECH_TOO_FAST', 'narration', `${(wordCount / sec(spoken)).toFixed(2)} words per second`);
  }
  for (let i = 1; i < speech.length; i++) {
    const gap = speech[i].start - speech[i - 1].end;
    if (gap >= 0 && gap < 18)
      add(
        'SPEECH_GAP_SHORT',
        speech[i].path,
        `${fmt(gap)} before "${speech[i].text.slice(0, 40)}…"`,
      );
  }
  // A cut inside a paragraph is fine at a sentence pause (from the TTS timing, if given).
  const pauses = options.sentencePauses ?? [];
  for (let i = 1; i < shots.length; i++) {
    const cut = shots[i].start;
    if (pauses.some((p) => Math.abs(p - cut) <= 12)) continue;
    const inside = speech.find((s) => cut > s.start + 6 && cut < s.end - 6);
    if (inside)
      add(
        'CUT_MID_SENTENCE',
        shots[i].path,
        `Cut at ${fmt(cut)} inside "${inside.text.slice(0, 50)}…"`,
      );
  }
  for (const s of shots.filter((x) => x.shot.kind === 'breathing_video')) {
    const talk = speech.find((n) => n.start < s.end && s.start < n.end);
    if (talk)
      add('SPEECH_IN_BREATH', s.path, `${s.shot.id} has speech "${talk.text.slice(0, 40)}…"`);
  }

  const order = { blocker: 0, warning: 1 };
  findings.sort(
    (a, b) =>
      order[a.severity] - order[b.severity] ||
      a.path.localeCompare(b.path, 'en', { numeric: true }),
  );
  const blockers = findings.filter((f) => f.severity === 'blocker').length;
  return {
    ok: blockers === 0,
    blockers,
    warnings: findings.length - blockers,
    findings,
    totalFrames: total,
  };
}

/** Sentence pauses (absolute frames) from a 063 narration-timing file. */
export function sentencePausesFromTiming(timing) {
  return (timing?.chapters ?? []).flatMap((c) =>
    (c.paragraphs ?? []).flatMap((p) => p.sentencePauseFrames ?? []),
  );
}

/** Plain-text report, one finding per line. */
export function formatLintReport(result) {
  const lines = result.findings.map(
    (f) => `${f.severity === 'blocker' ? 'BLOCKER' : 'warning'} ${f.code} ${f.path}: ${f.message}`,
  );
  lines.push(
    `059 SCENE LINT ${result.ok ? 'PASS' : 'FAIL'}: ${result.blockers} blocker(s), ${result.warnings} warning(s), ${fmt(result.totalFrames)}`,
  );
  return lines.join('\n');
}
