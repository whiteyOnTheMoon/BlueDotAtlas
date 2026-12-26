/**
 * Roadmap 137: studio render. Compiles the saved scene plan (135) and the approved narration
 * timing (128/129) into a Scene-Director document V1 (049) for the scene renderer (057/062),
 * and estimates the remaining render time. Pure: no files, no database.
 *
 * Mapping per plan scene (one shot each, cut into the first, short crossfades after):
 * - project media: the first cleared asset fills the frame (video: slow push-in, still: Ken
 *   Burns) with its credit as a source line; a video in consecutive scenes runs on (159);
 * - renderer animations (generated visuals or a documented fallback): a title card with the
 *   visual's subject. Data-driven charts and maps (055/056) are not drawn from a plan yet.
 */
import { validateSceneDocument, type SceneDocumentV1 } from './scene-schema/v1.js';
import type { ScenePlan } from './scene-director.js';
import { RENDER_BUDGET } from './render-preflight.js';

export const STUDIO_RENDER_VERSION = 'studio-render-137-v1';
export const STUDIO_RENDER_KIND = 'studio_film_137';
const FPS = 30;
const CROSSFADE = 10;

const BEAT: Record<string, SceneDocumentV1['scenes'][number]['beat']> = {
  hook: 'arrival',
  context: 'context',
  event: 'news',
  science: 'meaning',
  consequences: 'future',
  conclusion: 'takeaway',
};

export type StudioRenderMedia = {
  id: string;
  kind: string;
  credit: string | null;
  /** Clip length (video); lets a clip run on over the next scenes (159). */
  durationSeconds?: number | null;
};

/**
 * DEC-190: every studio film opens with the approved brand intro (2.5 s, with its sound) and
 * ends with the brand outro (6 s), as the hurricane film did. The narration starts after the
 * intro; chapters and subtitles shift by INTRO_SECONDS.
 */
export const BRAND_INTRO_FRAMES = 75;
export const BRAND_OUTRO_FRAMES = 180;
export const INTRO_SECONDS = BRAND_INTRO_FRAMES / FPS;
export const BRAND_INTRO_ID = 'brand-intro';
export const BRAND_OUTRO_ID = 'brand-outro';

export type CompileInput = {
  jobId: string;
  title: string;
  plan: ScenePlan;
  /** Narration text per segment (from the script version of the plan). */
  texts: Record<string, string>;
  /** Media of the plan with their kind and credit (rights already cleared, 106). */
  media: StudioRenderMedia[];
  /** Brand intro and outro around the film (DEC-190); off only for old tests. */
  brand?: boolean;
};

const clip = (text: string, max: number) =>
  text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…';
export const assetRefId = (assetId: string) => 'm-' + assetId;

export function compileSceneDocument(input: CompileInput) {
  const { plan } = input;
  if (!plan.ready || plan.durationSeconds === null)
    throw new Error('Only a ready scene plan with an approved narration can be rendered');
  const total = Math.round(plan.durationSeconds * FPS);
  const starts = plan.scenes.map((s, i) => (i === 0 ? 0 : Math.round(s.start! * FPS)));
  const media = new Map(input.media.map((m) => [m.id, m]));
  const used = new Map<string, StudioRenderMedia>();
  // 159 (DEC-183): a video shown in consecutive scenes runs on: the next scene starts where
  // the previous one stopped (hard cut), as far as the clip is long enough.
  let previous: { assetId: string; inFrame: number; frames: number } | null = null;
  const own = plan.scenes.map((s) =>
    s.medium?.type === 'media'
      ? s.medium.assetIds.map((id) => media.get(id)).find((m) => m !== undefined)
      : undefined,
  );
  // DEC-190: footage everywhere. A scene without its own medium continues the previous clip
  // when there is enough of it left, otherwise it borrows the nearest other medium of the film
  // (never a plain text card while the film has any picture at all).
  const borrowed = new Set<number>();
  const pick = (i: number, prev: StudioRenderMedia | undefined) => {
    if (own[i]) return own[i];
    const near = [...own.keys()]
      .filter((k) => own[k])
      .sort((a, b) => Math.abs(a - i) - Math.abs(b - i) || b - a);
    const other = near.find((k) => own[k]!.id !== prev?.id);
    // A video runs on; a still is not shown twice in a row when another picture exists.
    const chosen =
      prev?.kind === 'video' ? prev : other === undefined ? prev : (own[other] ?? prev);
    if (!chosen) return undefined;
    borrowed.add(i);
    return chosen;
  };
  let prevAsset: StudioRenderMedia | undefined;
  const chosenAssets = plan.scenes.map((_, i) => {
    const a = pick(i, prevAsset);
    prevAsset = a;
    return a;
  });
  const scenes = plan.scenes.map((s, i) => {
    const from = starts[i]!;
    const to = i + 1 < starts.length ? starts[i + 1]! : total;
    const frames = to - from;
    if (frames < 2) throw new Error(`Scene ${s.segmentId} is too short to render`);
    let asset = chosenAssets[i];
    let inFrame = 0;
    let runsOn = !!asset && asset.kind === 'video' && previous?.assetId === asset.id;
    if (runsOn) {
      const next = previous!.inFrame + previous!.frames;
      const length = asset!.durationSeconds ? Math.floor(asset!.durationSeconds * FPS) : null;
      if (borrowed.has(i) && length !== null && next + frames > length) {
        // Not enough clip left: borrow the nearest different medium instead.
        const near = [...own.keys()]
          .filter((k) => own[k] && own[k]!.id !== asset!.id)
          .sort((a, b) => Math.abs(a - i) - Math.abs(b - i) || b - a)[0];
        if (near !== undefined) {
          asset = own[near];
          runsOn = false;
        }
      }
      if (runsOn)
        inFrame = length === null || next + frames <= length ? next : Math.max(0, length - frames);
    }
    previous = asset ? { assetId: asset.id, inFrame, frames } : null;
    const transitionIn =
      (i === 0 && !input.brand) || frames <= CROSSFADE * 2 || runsOn
        ? { type: 'cut' as const, frames: 0 }
        : { type: 'crossfade' as const, frames: CROSSFADE };
    let shot: SceneDocumentV1['scenes'][number]['shots'][number];
    if (asset) {
      used.set(asset.id, asset);
      const still = asset.kind === 'image';
      shot = {
        id: 'S' + (i + 1),
        kind: 'footage_fullscreen',
        duration: { frames },
        assetIds: [assetRefId(asset.id)],
        assetInFrame: inFrame,
        overlays: asset.credit
          ? [
              {
                style: 'source_credit',
                text: clip(asset.credit, 140),
                startFrame: 0,
                endFrame: frames,
                sourceIds: [],
                dataRefIds: [],
              },
            ]
          : [],
        animation: still
          ? i % 2
            ? { type: 'pull_out', fromScale: 1.12, toScale: 1, easing: 'ease_in_out' }
            : { type: 'ken_burns', fromScale: 1, toScale: 1.12, easing: 'ease_in_out' }
          : { type: 'push_in', fromScale: 1, toScale: 1.06, easing: 'ease_in_out' },
        transitionIn,
      };
    } else {
      shot = {
        id: 'S' + (i + 1),
        kind: 'text_card',
        duration: { frames },
        assetIds: [],
        assetInFrame: 0,
        overlays: [
          {
            style: 'title',
            text: clip(s.visual?.subject ?? s.section, 140),
            startFrame: 0,
            endFrame: frames,
            sourceIds: [],
            dataRefIds: [],
          },
        ],
        animation: { type: 'none', fromScale: 1, toScale: 1, easing: 'ease_in_out' },
        transitionIn,
      };
    }
    const text = input.texts[s.segmentId];
    const startFrame = Math.max(0, Math.round(s.start! * FPS) - from);
    const endFrame = Math.min(frames, Math.round(s.end! * FPS) - from);
    const narration =
      text && endFrame > startFrame
        ? [{ id: 'N' + (i + 1), text: clip(text, 400), startFrame, endFrame, sourceIds: [] }]
        : [];
    return {
      id: 'scene-' + (i + 1),
      beat: BEAT[s.section] ?? 'context',
      title: clip(s.visual?.subject ?? s.section, 120),
      shots: [shot],
      narration,
    };
  });
  const brandScenes = input.brand
    ? {
        intro: {
          id: 'scene-intro',
          beat: 'intro' as const,
          title: 'BlueDotAtlas',
          shots: [
            {
              id: 'B-intro',
              kind: 'brand_intro' as const,
              duration: { frames: BRAND_INTRO_FRAMES },
              assetIds: [BRAND_INTRO_ID],
              assetInFrame: 0,
              overlays: [],
              animation: {
                type: 'none' as const,
                fromScale: 1,
                toScale: 1,
                easing: 'ease_in_out' as const,
              },
              transitionIn: { type: 'cut' as const, frames: 0 },
            },
          ],
          narration: [],
        },
        outro: {
          id: 'scene-outro',
          beat: 'outro' as const,
          title: 'BlueDotAtlas',
          shots: [
            {
              id: 'B-outro',
              kind: 'brand_outro' as const,
              duration: { frames: BRAND_OUTRO_FRAMES },
              assetIds: [BRAND_OUTRO_ID],
              assetInFrame: 0,
              overlays: [],
              animation: {
                type: 'none' as const,
                fromScale: 1,
                toScale: 1,
                easing: 'ease_in_out' as const,
              },
              transitionIn: { type: 'crossfade' as const, frames: CROSSFADE },
            },
          ],
          narration: [],
        },
      }
    : null;
  const doc = {
    schemaVersion: 1 as const,
    id: 'studio-' + input.jobId.slice(0, 8),
    title: clip(input.title, 160),
    language: 'en' as const,
    fps: 30 as const,
    width: 1920 as const,
    height: 1080 as const,
    durationFrames: total + (brandScenes ? BRAND_INTRO_FRAMES + BRAND_OUTRO_FRAMES : 0),
    sources: [],
    assets: [
      ...(brandScenes
        ? [BRAND_INTRO_ID, BRAND_OUTRO_ID].map((id) => ({
            id,
            kind: 'brand' as const,
            rightsStatus: 'cleared' as const,
            credit: 'BlueDotAtlas',
            sourceIds: [],
          }))
        : []),
      ...[...used.values()].map((m) => ({
        id: assetRefId(m.id),
        kind: m.kind === 'image' ? ('still' as const) : ('footage' as const),
        rightsStatus: 'cleared' as const,
        ...(m.credit ? { credit: clip(m.credit, 200) } : {}),
        sourceIds: [],
      })),
    ],
    dataRefs: [],
    scenes: brandScenes ? [brandScenes.intro, ...scenes, brandScenes.outro] : scenes,
    publicationAuthorized: false as const,
  };
  const valid = validateSceneDocument(doc);
  if (!valid.ok) throw new Error('Scene document invalid: ' + valid.errors.slice(0, 3).join('; '));
  return { document: valid.document, mediaIds: [...used.keys()] };
}

/**
 * Non-binding remaining time in minutes. Before the start: the 061 benchmark rate. While
 * running with progress: extrapolated from the elapsed time. Null when nothing is known.
 */
export function renderEtaMinutes(input: {
  status: string;
  filmSeconds: number | null;
  progressPct: number;
  elapsedMs: number | null;
}) {
  if (['succeeded', 'failed', 'cancelled'].includes(input.status)) return 0;
  const benchmark =
    input.filmSeconds === null
      ? null
      : (input.filmSeconds / 60) * RENDER_BUDGET.renderMinutesPerFilmMinute;
  if (input.status === 'running' && input.elapsedMs !== null && input.progressPct >= 5) {
    const totalMs = (input.elapsedMs * 100) / input.progressPct;
    return Math.max(1, Math.ceil((totalMs - input.elapsedMs) / 60_000));
  }
  if (benchmark === null) return null;
  const left = benchmark * (1 - Math.min(99, Math.max(0, input.progressPct)) / 100);
  return Math.max(1, Math.ceil(left));
}
