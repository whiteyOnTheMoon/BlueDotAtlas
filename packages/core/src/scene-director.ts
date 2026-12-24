/**
 * Roadmap 135: SceneDirectorJob. After script (120) and voice (129) are approved, every scene
 * (narration segment) is planned with its time on the approved narration, its visual (116),
 * its sources (claims) and the medium or animation that fills it: approved project media with
 * cleared project rights (106/110), or a renderer-built animation (generated visual kinds or a
 * documented "generated graphic" fallback from 109). Missing pieces are listed as gaps per
 * scene, never filled silently; only a plan without gaps is ready for rendering.
 */

export const SCENE_DIRECTOR_VERSION = 'scene-director-135-v1';

/** Visual kinds the renderer builds itself (051/055–058): no media file needed. */
export const GENERATED_KINDS = ['map', 'chart', 'diagram', 'timeline', 'text_card', 'brand'];

const DEFAULT_ANIMATION: Record<string, string> = {
  map: 'map_flight',
  chart: 'chart_reveal',
  diagram: 'diagram_build',
  timeline: 'timeline_reveal',
  text_card: 'none',
  brand: 'none',
  still: 'ken_burns',
  footage: 'none',
};

export type SceneGapCode =
  'no_timing' | 'no_visual' | 'no_source' | 'no_medium' | 'rights_not_cleared';

export const GAP_TEXT: Record<SceneGapCode, string> = {
  no_timing: 'No time on the approved narration.',
  no_visual: 'No visual intent in the script.',
  no_source: 'No source (claim) for this scene.',
  no_medium: 'No medium and no documented animation fallback.',
  rights_not_cleared: 'Assigned media have no cleared project rights.',
};

export type DirectorSegment = {
  segmentId: string;
  sectionId: string;
  section: string;
  text: string;
  claimIds: string[];
  visualIntent: { kind: string; subject: string } | null;
  animationIntent: { kind: string } | null;
};

export type DirectorInput = {
  script: { version: number; hash: string };
  segments: DirectorSegment[];
  narration: {
    takeId: string;
    timingHash: string;
    durationSeconds: number;
    segments: { segmentId: string; start: number; end: number }[];
  } | null;
  /** Assigned project media per scene (110). */
  selection: Record<string, { assigned: string[]; confirmed: boolean }>;
  /** Project media with their effective project rights (106). */
  assets: { id: string; kind: string; rights: string }[];
  /** Documented coverage fallbacks per scene that still apply (109). */
  fallbacks: Record<string, string>;
};

export type ScenePlanEntry = {
  segmentId: string;
  sectionId: string;
  section: string;
  start: number | null;
  end: number | null;
  visual: { kind: string; subject: string } | null;
  sources: string[];
  medium:
    | { type: 'media'; assetIds: string[] }
    | { type: 'animation'; animation: string; reason: 'generated_visual' | 'fallback' }
    | null;
  gaps: SceneGapCode[];
  warnings: string[];
};

export type ScenePlan = {
  version: typeof SCENE_DIRECTOR_VERSION;
  scriptVersion: number;
  scriptHash: string;
  takeId: string | null;
  timingHash: string | null;
  durationSeconds: number | null;
  scenes: ScenePlanEntry[];
  summary: { scenes: number; complete: number; gaps: number };
  ready: boolean;
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** At most this many consecutive scenes show one clip (159: footage is scarce). */
export const MAX_CLIP_RUN = 3;

const clipOf = (s: ScenePlanEntry | undefined, assets: Map<string, { kind: string }>) =>
  s?.medium?.type === 'media' && assets.get(s.medium.assetIds[0]!)?.kind === 'video'
    ? s.medium.assetIds[0]!
    : null;

/**
 * Roadmap 159 (DEC-183): a scene without a medium and with the documented fallback
 * "continue_clip" shows the clip of its neighbour scene running on (the previous scene first,
 * then the next one), as long as no more than MAX_CLIP_RUN consecutive scenes share the clip.
 * The render compiler continues the clip where the previous scene stopped. Without such a
 * clip the scene gets a generated graphic, with a warning.
 */
function continueClips(
  scenes: ScenePlanEntry[],
  input: DirectorInput,
  assets: Map<string, { kind: string }>,
) {
  const runOf = (i: number, id: string) => {
    let n = 1;
    for (let k = i - 1; k >= 0 && clipOf(scenes[k], assets) === id; k--) n++;
    for (let k = i + 1; k < scenes.length && clipOf(scenes[k], assets) === id; k++) n++;
    return n;
  };
  scenes.forEach((scene, i) => {
    if (input.fallbacks[scene.segmentId] !== 'continue_clip' || scene.medium) return;
    if (!scene.gaps.includes('no_medium') && !scene.gaps.includes('rights_not_cleared')) return;
    for (const [k, label] of [
      [i - 1, 'previous'],
      [i + 1, 'next'],
    ] as const) {
      const id = clipOf(scenes[k], assets);
      if (!id || runOf(k, id) >= MAX_CLIP_RUN) continue;
      scene.medium = { type: 'media', assetIds: [id] };
      scene.gaps = scene.gaps.filter((g) => g !== 'no_medium' && g !== 'rights_not_cleared');
      scene.warnings.push(`The clip of the ${label} scene runs on here (documented fallback).`);
      return;
    }
    // No neighbour clip to continue (or the run is full): a generated graphic, said openly.
    scene.medium = { type: 'animation', animation: 'ken_burns', reason: 'fallback' };
    scene.gaps = scene.gaps.filter((g) => g !== 'no_medium' && g !== 'rights_not_cleared');
    scene.warnings.push('No neighbour clip can run on here; a generated graphic is shown instead.');
  });
}

export function directScenes(input: DirectorInput): ScenePlan {
  const times = new Map((input.narration?.segments ?? []).map((s) => [s.segmentId, s]));
  const assets = new Map(input.assets.map((a) => [a.id, a]));
  const scenes = input.segments.map((g): ScenePlanEntry => {
    const gaps: SceneGapCode[] = [];
    const warnings: string[] = [];
    const t = times.get(g.segmentId);
    if (!t) gaps.push('no_timing');
    const visual = g.visualIntent
      ? { kind: g.visualIntent.kind, subject: g.visualIntent.subject }
      : null;
    if (!visual) gaps.push('no_visual');
    const sources = [...new Set(g.claimIds)];
    // The conclusion restates the take-away without new facts (114/115).
    if (!sources.length && g.section !== 'conclusion') gaps.push('no_source');

    let medium: ScenePlanEntry['medium'] = null;
    const pick = input.selection[g.segmentId];
    const assigned = (pick?.assigned ?? []).filter((id) => assets.has(id));
    const cleared = assigned.filter((id) => assets.get(id)!.rights === 'approved');
    const animationFor = (kind: string) =>
      g.animationIntent && g.animationIntent.kind !== 'none'
        ? g.animationIntent.kind
        : (DEFAULT_ANIMATION[kind] ?? 'none');
    if (visual && GENERATED_KINDS.includes(visual.kind)) {
      medium = {
        type: 'animation',
        animation: animationFor(visual.kind),
        reason: 'generated_visual',
      };
    } else if (cleared.length) {
      medium = { type: 'media', assetIds: cleared };
      if (cleared.length < assigned.length)
        warnings.push(
          `${assigned.length - cleared.length} assigned medium without cleared rights is left out.`,
        );
      if (pick && !pick.confirmed)
        warnings.push('The media selection of this scene is not confirmed yet.');
    } else if (input.fallbacks[g.segmentId] === 'generated_graphic') {
      medium = { type: 'animation', animation: 'ken_burns', reason: 'fallback' };
    } else if (visual) {
      gaps.push(assigned.length ? 'rights_not_cleared' : 'no_medium');
    }
    return {
      segmentId: g.segmentId,
      sectionId: g.sectionId,
      section: g.section,
      start: t ? r3(t.start) : null,
      end: t ? r3(t.end) : null,
      visual,
      sources,
      medium,
      gaps,
      warnings,
    };
  });
  continueClips(scenes, input, assets);
  const complete = scenes.filter((s) => !s.gaps.length).length;
  return {
    version: SCENE_DIRECTOR_VERSION,
    scriptVersion: input.script.version,
    scriptHash: input.script.hash,
    takeId: input.narration?.takeId ?? null,
    timingHash: input.narration?.timingHash ?? null,
    durationSeconds: input.narration ? r3(input.narration.durationSeconds) : null,
    scenes,
    summary: {
      scenes: scenes.length,
      complete,
      gaps: scenes.reduce((n, s) => n + s.gaps.length, 0),
    },
    ready: !!input.narration && scenes.length > 0 && complete === scenes.length,
  };
}
