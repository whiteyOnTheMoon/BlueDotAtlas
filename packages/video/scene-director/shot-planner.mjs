// Roadmap 052: Shot planner with rhythm rules.
// Derives a sequence of shots from the narration timing (paragraphs and sentence pauses)
// and a media catalog (clip length, shot size, motifs), and measures how varied the result is:
// shot size, direction of movement and motif repetition. No endless loops of the same
// B-roll: the same clip twice in a row only when no other free clip shows the motif,
// and then the shot carries that reason.
// Pure functions, no media access. The output plugs into the 063 scene builder.

export const FPS = 30;
export const SHOT_SIZES = Object.freeze(['global', 'wide', 'medium', 'close']);
/** Camera movements in the order the planner rotates through them. */
export const MOTIONS = Object.freeze(['push_in', 'pan_right', 'pull_out', 'pan_left']);

export const PLANNER_RULES = Object.freeze({
  minShotSeconds: 3,
  targetShotSeconds: 7,
  maxShotSeconds: 12,
  /** Skip clip openings (title cards, fades). */
  minIn: 3,
  /** Never use the last seconds of a foreign clip (logos, end cards). */
  tailGuard: 3,
  /** Reserve for the outgoing crossfade, so the render never runs out of clip. */
  blendSeconds: 1,
  /** Same clip in a row: more than this is a loop (a stated reason allows one repeat, never three). */
  maxSameAssetRun: 1,
  /** Same main motif in a row (footage only): more than this needs a reason. */
  maxSameMotifRun: 3,
  /** Share of neighbouring footage shots that change shot size / movement. */
  minSizeChangeRate: 0.4,
  minMotionChangeRate: 0.6,
  /** 063 cut rules: cut 0.4 s before the next paragraph, breathing shot 0.6 s after the last word. */
  cutBeforeSpeechFrames: 12,
  afterLastSpeechFrames: 18,
});

/** Rhythm findings: stable code → severity and description (docs + tests). */
export const RHYTHM_RULES = Object.freeze({
  BROLL_LOOP: ['blocker', 'The same clip several times in a row without a stated reason'],
  SEGMENT_REUSED: ['blocker', 'The same part of a clip is shown twice'],
  MOTIF_LOOP: [
    'warning',
    'The same motif in too many footage shots in a row without a stated reason',
  ],
  SIZE_MONOTONE: ['warning', 'Shot size hardly changes between neighbouring shots'],
  MOTION_MONOTONE: ['warning', 'Camera movement hardly changes between neighbouring shots'],
});

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Motifs of a text: every motif with at least one keyword in it (case-insensitive, word start). */
export function motifsOf(text, keywords) {
  const found = [];
  for (const [motif, words] of Object.entries(keywords ?? {})) {
    if (words.some((w) => new RegExp(`(^|[^\\p{L}])${escape(w)}`, 'iu').test(text)))
      found.push(motif);
  }
  return found;
}

/**
 * Splits [start, end) at sentence pauses so every piece is between min and max seconds and
 * as close as possible to the target length. Returns the cut frames (without start and end).
 */
export function splitSpan(start, end, pauses, rules = PLANNER_RULES) {
  const min = rules.minShotSeconds * FPS;
  const max = rules.maxShotSeconds * FPS;
  const target = rules.targetShotSeconds * FPS;
  const points = [
    start,
    ...[...new Set(pauses)].filter((p) => p >= start + min && p <= end - min).sort((a, b) => a - b),
    end,
  ];
  // Dynamic programming over the candidate cut points.
  const best = points.map(() => ({ cost: Infinity, prev: -1 }));
  best[0].cost = 0;
  for (let j = 1; j < points.length; j++) {
    for (let i = 0; i < j; i++) {
      const len = points[j] - points[i];
      if (len < min && !(i === 0 && j === points.length - 1)) continue;
      const over = Math.max(0, len - max);
      const cost = best[i].cost + (len - target) ** 2 + over * over * 50;
      if (cost < best[j].cost) best[j] = { cost, prev: i };
    }
  }
  const cuts = [];
  for (let k = best[points.length - 1].prev; k > 0; k = best[k].prev) cuts.unshift(points[k]);
  return cuts;
}

/** Free segment of a clip: earliest start ≥ from where `seconds` fit before the tail guard. */
function freeSegment(item, used, seconds, rules) {
  const from = Math.max(item.usableFrom ?? 0, item.earlyOk ? 0 : rules.minIn);
  const limit = item.seconds - rules.tailGuard;
  const taken = (used.get(item.id) ?? []).slice().sort((a, b) => a[0] - b[0]);
  let at = from;
  for (const [a, b] of taken) {
    if (at + seconds <= a) break;
    at = Math.max(at, b);
  }
  return at + seconds <= limit + 1e-9 ? Math.round(at * 10) / 10 : null;
}

/**
 * Plans the shots of a film.
 * @param {any} timing 063 narration timing (chapters → paragraphs with frames and sentence pauses)
 * @param {{ items: any[], motifKeywords: Record<string, string[]> }} catalog media catalog
 * @param {{ rules?: Partial<typeof PLANNER_RULES>, storyboard?: { beats?: string[],
 *   paragraphs?: Record<string, { visual?: 'infographic', share?: number, dataRefs?: string[], overlays?: any[], motifs?: string[] }> } }} [options]
 */
export function planShots(timing, catalog, options = {}) {
  const rules = { ...PLANNER_RULES, ...options.rules };
  const board = options.storyboard ?? {};
  const items = catalog.items.filter((x) => !x.excluded);
  const used = new Map();
  const chapters = [];
  let prev = null;
  let motionIndex = 0;
  const breathClips = [];

  const take = (item, seconds) => {
    const at = freeSegment(item, used, seconds + rules.blendSeconds, rules);
    used.set(item.id, [...(used.get(item.id) ?? []), [at, at + seconds + rules.blendSeconds]]);
    return at;
  };
  const nextMotion = () => {
    let m = MOTIONS[motionIndex++ % MOTIONS.length];
    if (prev && m === prev.anim) m = MOTIONS[motionIndex++ % MOTIONS.length];
    return m;
  };

  /** Best free clip for a slot: motif match first, then variation against the previous shots. */
  const choose = (wanted, seconds, recent, { breath = false } = {}) => {
    const scored = [];
    for (const item of items) {
      if (breath && (item.kind === 'map' || item.id === prev?.asset)) continue;
      if (freeSegment(item, used, seconds + rules.blendSeconds, rules) === null) continue;
      const matched = item.motifs.filter((m) => wanted.includes(m));
      // Showing the subject counts most; further matching motifs only break ties.
      let score = matched.length ? 10 + (matched.length - 1) * 2 : 0;
      if (prev && item.id === prev.asset) score -= 9;
      else {
        if (recent.includes(item.id)) score -= 4;
        if (prev && item.shotSize === prev.shotSize) score -= 3;
        if (prev && item.motifs[0] === prev.motif) score -= 2;
      }
      if (breath)
        score +=
          (item.shotSize === 'wide' || item.shotSize === 'global' ? 3 : 0) -
          breathClips.filter((id) => id === item.id).length * 8;
      scored.push({ item, matched, score });
    }
    scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
    return scored;
  };

  timing.chapters.forEach((ch, ci) => {
    const shots = [];
    const recent = [];
    let cursor = ch.startFrame;
    const ids = ch.paragraphs.map((p) => p.id);
    ch.paragraphs.forEach((p, pi) => {
      const end =
        pi + 1 < ids.length
          ? ch.paragraphs[pi + 1].startFrame - rules.cutBeforeSpeechFrames
          : ch.speechEndFrame + rules.afterLastSpeechFrames;
      const hint = board.paragraphs?.[p.id] ?? {};
      const wanted = hint.motifs ?? motifsOf(p.text, catalog.motifKeywords);
      let cuts = splitSpan(cursor, end, p.sentencePauseFrames ?? [], rules);
      const pieces = [cursor, ...cuts, end];
      pieces.slice(1).forEach((to, k) => {
        const from = pieces[k];
        const frames = to - from;
        if (k === 0 && hint.visual === 'infographic') {
          const shot = {
            paragraph: p.id,
            start: from,
            frames,
            kind: 'infographic',
            anim: 'diagram_build',
            dataRefs: hint.dataRefs ?? [],
            overlays: hint.overlays ?? [],
            reason: 'storyboard: infographic',
          };
          shots.push(shot);
          prev = { ...shot, asset: null, shotSize: 'graphic', motif: 'graphic' };
          return;
        }
        const seconds = frames / FPS;
        const ranked = choose(wanted, seconds, recent);
        if (!ranked.length)
          throw new Error(`052: no free clip for ${p.id} (${seconds.toFixed(1)} s)`);
        // A justified repeat may follow once; a third shot of the same clip is never planned.
        const run =
          shots.length >= 1 &&
          prev?.asset &&
          shots.at(-1).asset === prev.asset &&
          shots.at(-2)?.asset === prev.asset;
        const forced =
          run && ranked[0].item.id === prev.asset
            ? ranked.find((r) => r.item.id !== prev.asset)
            : undefined;
        const pick = forced ?? ranked[0];
        const reasons = [];
        if (forced) reasons.push(`breaks a run of ${prev.asset}`);
        if (pick.matched.length) reasons.push('motif ' + pick.matched.join('+'));
        else
          reasons.push(
            wanted.length
              ? `no other clip for ${wanted.join('/')}; context footage`
              : 'no motif in the text; context footage',
          );
        let justification;
        if (prev && pick.item.id === prev.asset) {
          const alternatives = ranked.filter(
            (r) =>
              r.item.id !== pick.item.id && (pick.matched.length === 0 || r.matched.length > 0),
          );
          justification = alternatives.length
            ? undefined
            : `only free clip showing ${pick.matched.join('+') || 'this context'}`;
        }
        const motifRun = prev && pick.item.motifs[0] === prev.motif && pick.matched.length > 0;
        if (motifRun) justification ??= `text is about ${pick.item.motifs[0]}`;
        const anim =
          pick.item.kind === 'map' ? (prev?.anim === 'push_in' ? 'none' : 'push_in') : nextMotion();
        const shot = {
          paragraph: p.id,
          start: from,
          frames,
          asset: pick.item.id,
          kind:
            pick.item.kind === 'map'
              ? 'map'
              : hint.overlays?.length && hint.visual !== 'infographic'
                ? 'footage_with_overlay'
                : 'footage_fullscreen',
          in: take(pick.item, seconds),
          anim,
          shotSize: pick.item.shotSize,
          motif: pick.item.motifs[0],
          reason: reasons.join('; '),
          ...(justification ? { justification } : {}),
          ...(hint.overlays?.length && hint.visual !== 'infographic' && k === 0
            ? { overlays: hint.overlays }
            : {}),
        };
        shots.push(shot);
        recent.push(pick.item.id);
        if (recent.length > 3) recent.shift();
        prev = shot;
      });
      cursor = end;
    });
    // Breathing shot to the end of the chapter: calm, wide, no repeat of the last clip.
    const last = ci + 1 === timing.chapters.length;
    const breathEnd = last ? timing.outroStartFrame : ch.endFrame;
    const frames = breathEnd - cursor;
    const pick = choose(catalog.breathMotifs ?? [], frames / FPS, recent, { breath: true })[0];
    if (!pick) throw new Error(`052: no free clip for the breathing shot of chapter ${ci + 1}`);
    breathClips.push(pick.item.id);
    const breath = {
      paragraph: null,
      start: cursor,
      frames,
      asset: pick.item.id,
      kind: 'breathing_video',
      in: take(pick.item, frames / FPS),
      anim: 'none',
      shotSize: pick.item.shotSize,
      motif: pick.item.motifs[0],
      reason: 'breathing shot: no speech, prefers a wide, unused clip',
    };
    prev = breath;
    chapters.push({ index: ci + 1, beat: board.beats?.[ci] ?? 'context', shots, breath });
  });
  return { rules, chapters };
}

/** All planned shots in film order, breathing shots included. */
export const flatShots = (plan) => plan.chapters.flatMap((c) => [...c.shots, c.breath]);

/**
 * Rhythm report for a planned or hand-made shot list.
 * Shots need `asset` (null for graphics), `shotSize`, `motif`, `anim`, `in`, `frames`; `justification` states why a repeat is intended.
 */
export function rhythmReport(shots, rules = PLANNER_RULES) {
  const findings = [];
  const add = (code, at, message) =>
    findings.push({ code, severity: RHYTHM_RULES[code][0], at, message });
  const footage = shots.filter((s) => s.asset);
  // Runs of the same clip and of the same motif (graphics break a run).
  let assetRun = 1;
  let motifRun = 1;
  let maxAssetRun = 1;
  let maxMotifRun = 1;
  for (let i = 1; i < shots.length; i++) {
    const a = shots[i - 1];
    const b = shots[i];
    assetRun = b.asset && a.asset === b.asset ? assetRun + 1 : 1;
    motifRun = b.asset && a.asset && b.motif && a.motif === b.motif ? motifRun + 1 : 1;
    maxAssetRun = Math.max(maxAssetRun, assetRun);
    maxMotifRun = Math.max(maxMotifRun, motifRun);
    const run = shots.slice(i - assetRun + 1, i + 1);
    if (assetRun > rules.maxSameAssetRun && run.slice(1).some((s) => !s.justification))
      add('BROLL_LOOP', i, `${b.asset} ${assetRun}× in a row (shot ${i})`);
    const mrun = shots.slice(i - motifRun + 1, i + 1);
    if (motifRun > rules.maxSameMotifRun && mrun.slice(1).some((s) => !s.justification))
      add('MOTIF_LOOP', i, `motif ${b.motif} ${motifRun}× in a row (shot ${i})`);
  }
  // Same part of a clip twice.
  const segments = new Map();
  shots.forEach((s, i) => {
    if (!s.asset) return;
    const from = s.in ?? 0;
    const to = from + s.frames / FPS;
    for (const o of segments.get(s.asset) ?? [])
      if (from < o.to - 1e-6 && o.from < to - 1e-6)
        add(
          'SEGMENT_REUSED',
          i,
          `${s.asset} ${from.toFixed(1)}–${to.toFixed(1)} s also in shot ${o.i}`,
        );
    segments.set(s.asset, [...(segments.get(s.asset) ?? []), { from, to, i }]);
  });
  const pairs = footage.slice(1).map((s, i) => [footage[i], s]);
  const rate = (pred) => (pairs.length ? pairs.filter(pred).length / pairs.length : 1);
  const sizeChangeRate = rate(([a, b]) => a.shotSize !== b.shotSize);
  const motionChangeRate = rate(([a, b]) => a.anim !== b.anim);
  if (sizeChangeRate < rules.minSizeChangeRate)
    add(
      'SIZE_MONOTONE',
      null,
      `shot size changes in ${(sizeChangeRate * 100).toFixed(0)} % of cuts`,
    );
  if (motionChangeRate < rules.minMotionChangeRate)
    add(
      'MOTION_MONOTONE',
      null,
      `camera movement changes in ${(motionChangeRate * 100).toFixed(0)} % of cuts`,
    );
  const blockers = findings.filter((f) => f.severity === 'blocker').length;
  return {
    ok: blockers === 0,
    metrics: {
      shots: shots.length,
      footageShots: footage.length,
      distinctClips: new Set(footage.map((s) => s.asset)).size,
      sizeChangeRate: Math.round(sizeChangeRate * 100) / 100,
      motionChangeRate: Math.round(motionChangeRate * 100) / 100,
      maxSameClipRun: maxAssetRun,
      maxSameMotifRun: maxMotifRun,
      justifiedShots: shots.filter((s) => s.justification).length,
    },
    findings,
  };
}

/**
 * 063 shot-plan format (consumed by scripts/build-scene-063.mjs). Shares are exact frame
 * shares; the builder snaps them back onto the same sentence pauses.
 */
export function toShotPlan063(plan, variant = 'auto-052') {
  return {
    schemaVersion: 1,
    roadmap: '052',
    variant,
    note: 'Generated by the 052 shot planner (packages/video/scene-director/shot-planner.mjs). Each shot carries the reason for its clip.',
    minIn: plan.rules.minIn,
    noReuse: true,
    tailGuard: plan.rules.tailGuard,
    chapters: plan.chapters.map((c) => {
      const span = new Map();
      for (const s of c.shots) span.set(s.paragraph, (span.get(s.paragraph) ?? 0) + s.frames);
      // Rounded shares; the last shot of a paragraph takes the remainder so they add up to 1.
      const given = new Map();
      const share = (s, i) => {
        const lastOfParagraph = c.shots[i + 1]?.paragraph !== s.paragraph;
        const value = lastOfParagraph
          ? 1 - (given.get(s.paragraph) ?? 0)
          : Math.round((s.frames / span.get(s.paragraph)) * 1e6) / 1e6;
        given.set(s.paragraph, (given.get(s.paragraph) ?? 0) + value);
        return value;
      };
      return {
        beat: c.beat,
        shots: c.shots.map((s, i) => ({
          ...(s.asset ? { asset: s.asset } : {}),
          kind: s.kind,
          ...(s.asset ? { in: s.in, anim: s.anim } : {}),
          until: s.paragraph,
          share: share(s, i),
          ...(s.dataRefs?.length ? { dataRefs: s.dataRefs } : {}),
          ...(s.overlays?.length ? { overlays: s.overlays } : {}),
          reason: s.reason,
          ...(s.justification ? { justification: s.justification } : {}),
        })),
        breath: { asset: c.breath.asset, in: c.breath.in, anim: 'none' },
      };
    }),
  };
}
