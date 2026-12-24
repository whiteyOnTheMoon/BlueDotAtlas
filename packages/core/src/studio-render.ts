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

export type CompileInput = {
  jobId: string;
  title: string;
  plan: ScenePlan;
  /** Narration text per segment (from the script version of the plan). */
  texts: Record<string, string>;
  /** Media of the plan with their kind and credit (rights already cleared, 106). */
  media: StudioRenderMedia[];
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
  const scenes = plan.scenes.map((s, i) => {
    const from = starts[i]!;
    const to = i + 1 < starts.length ? starts[i + 1]! : total;
    const frames = to - from;
    if (frames < 2) throw new Error(`Scene ${s.segmentId} is too short to render`);
    const asset =
      s.medium?.type === 'media'
        ? s.medium.assetIds.map((id) => media.get(id)).find((m) => m !== undefined)
        : undefined;
    let inFrame = 0;
    const runsOn = !!asset && asset.kind === 'video' && previous?.assetId === asset.id;
    if (runsOn) {
      const next = previous!.inFrame + previous!.frames;
      const length = asset.durationSeconds ? Math.floor(asset.durationSeconds * FPS) : null;
      inFrame = length === null || next + frames <= length ? next : Math.max(0, length - frames);
    }
    previous = asset ? { assetId: asset.id, inFrame, frames } : null;
    const transitionIn =
      i === 0 || frames <= CROSSFADE * 2 || runsOn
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
          ? { type: 'ken_burns', fromScale: 1, toScale: 1.12, easing: 'ease_in_out' }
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
  const doc = {
    schemaVersion: 1 as const,
    id: 'studio-' + input.jobId.slice(0, 8),
    title: clip(input.title, 160),
    language: 'en' as const,
    fps: 30 as const,
    width: 1920 as const,
    height: 1080 as const,
    durationFrames: total,
    sources: [],
    assets: [...used.values()].map((m) => ({
      id: assetRefId(m.id),
      kind: m.kind === 'image' ? ('still' as const) : ('footage' as const),
      rightsStatus: 'cleared' as const,
      ...(m.credit ? { credit: clip(m.credit, 200) } : {}),
      sourceIds: [],
    })),
    dataRefs: [],
    scenes,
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
