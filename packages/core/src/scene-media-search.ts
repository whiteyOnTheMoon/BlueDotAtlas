import type { MediaKind } from './media-assets.js';
import {
  eventTerm,
  rankInitialCandidates,
  titleKeywords,
  type InitialSearchPlan,
  type PlannedQuery,
  type RankCandidate,
  type RankedSuggestion,
} from './media-initial-search.js';

/**
 * Roadmap 108 (DEC-158): the second, scene-specific media search (SceneMediaSearchJob). After
 * the script is approved (120), each segment's visual intent (116) says what it needs. Footage
 * and stills are searched; maps, charts, diagrams and timelines are built by the renderer
 * (055/056) and need no search. Coverage compares the needed shots with the project's approved
 * media (104) that show the motif; scenes with a gap get their own queries and ranked
 * proposals for the scene director (054) to weigh. Deterministic, no model, no cost.
 */
export const SCENE_SEARCH_VERSION = 'scene-search-108-v1';
export const SCENE_SEARCH_MAX_QUERIES = 12;
export const SCENE_SEARCH_PER_QUERY = 8;
export const SCENE_SEARCH_MAX_PER_SCENE = 8;
/** DEC-191: videos ranked below the cut are kept as extra proposals (at most this many). */
export const SCENE_SEARCH_EXTRA_VIDEOS = 4;

/** Seconds per shot by tempo (052 rhythm rules: calm scenes hold longer). */
export const SHOT_SECONDS = { calm: 8, medium: 6, fast: 4 } as const;
const SEARCHABLE = new Set(['footage', 'still']);

export type SceneSegment = {
  sectionId: string;
  section: string;
  segmentId: string;
  expectedDurationSeconds: number;
  visualIntent: {
    kind: string;
    subject: string;
    tempo: 'calm' | 'medium' | 'fast';
    variants: string[];
  } | null;
};

/** An asset approved for the project (104), as far as coverage needs it. */
export type CoverageAsset = {
  id: string;
  kind: MediaKind;
  title: string;
  tags?: string[];
  usable: boolean;
};

export type SceneNeed = {
  segmentId: string;
  sectionId: string;
  section: string;
  kind: string | null;
  subject: string | null;
  durationSeconds: number;
  /** Why the scene is not searched (built by the renderer, or no visual intent). */
  skipped: 'generated' | 'no_intent' | null;
  shotsNeeded: number;
  matchingAssetIds: string[];
  /** Of the matching assets, those whose project rights are approved (106). */
  usableAssetIds: string[];
  gap: number;
  keywords: string[];
  queryIds: string[];
};

export type ScenePlan = {
  version: typeof SCENE_SEARCH_VERSION;
  scriptVersion: number;
  scriptHash: string;
  needs: SceneNeed[];
  queries: (PlannedQuery & { segmentId: string })[];
};

const textWords = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );

/** Subject keywords without the generic picture words of the intents. */
const GENERIC = new Set(
  `loop footage still image images photo photos video clip clips view shot shots picture
  lower third close wide aerial during before after showing shows`.split(/\s+/),
);
export function subjectKeywords(subject: string, limit = 5) {
  return titleKeywords(subject, 12)
    .filter((w) => !GENERIC.has(w.toLowerCase()))
    .slice(0, limit);
}

function shotsFor(seg: SceneSegment) {
  const tempo = seg.visualIntent?.tempo ?? 'medium';
  return Math.max(1, Math.ceil(seg.expectedDurationSeconds / SHOT_SECONDS[tempo]));
}

/**
 * Coverage and queries per scene. An asset matches a scene when it names at least two subject
 * keywords (or the only one), or the topic event and place together.
 */
export function scenePlan(input: {
  scriptVersion: number;
  scriptHash: string;
  segments: readonly SceneSegment[];
  assets: readonly CoverageAsset[];
  topic: Pick<InitialSearchPlan, 'place' | 'event'> | null;
}): ScenePlan {
  const assetWords = input.assets.map((a) => ({
    asset: a,
    words: textWords([a.title, ...(a.tags ?? [])].join(' ')),
  }));
  const place = input.topic?.place ?? null;
  const event = input.topic?.event ?? null;
  const needs: SceneNeed[] = input.segments.map((seg) => {
    const v = seg.visualIntent;
    const base = {
      segmentId: seg.segmentId,
      sectionId: seg.sectionId,
      section: seg.section,
      kind: v?.kind ?? null,
      subject: v?.subject ?? null,
      durationSeconds: seg.expectedDurationSeconds,
      queryIds: [] as string[],
    };
    if (!v || !SEARCHABLE.has(v.kind))
      return {
        ...base,
        skipped: v ? 'generated' : 'no_intent',
        shotsNeeded: 0,
        matchingAssetIds: [],
        usableAssetIds: [],
        gap: 0,
        keywords: [],
      } satisfies SceneNeed;
    const keywords = subjectKeywords(v.subject);
    const kw = keywords.map((k) => k.toLowerCase());
    const placeWords = place ? [...textWords(place)] : [];
    const eventWords = event ? [...textWords(event)] : [];
    const subjectWords = textWords(v.subject);
    const sceneNamesTopic =
      placeWords.some((w) => subjectWords.has(w)) || (!!event && eventTerm(v.subject) === event);
    const wantKinds: MediaKind[] = v.kind === 'footage' ? ['video', 'image'] : ['image'];
    const matching = assetWords
      .filter(({ asset }) => wantKinds.includes(asset.kind))
      .filter(({ words }) => {
        const hits = kw.filter((k) => words.has(k)).length;
        const byKeywords = hits >= Math.min(2, kw.length) && hits > 0;
        // The topic rule only holds for scenes that themselves name the place or the event.
        const byTopic =
          sceneNamesTopic &&
          placeWords.length > 0 &&
          placeWords.every((w) => words.has(w)) &&
          (eventWords.some((w) => words.has(w)) || eventTerm([...words].join(' ')) === event);
        return byKeywords || byTopic;
      })
      .map(({ asset }) => asset);
    const shotsNeeded = shotsFor(seg);
    return {
      ...base,
      skipped: null,
      shotsNeeded,
      matchingAssetIds: matching.map((a) => a.id),
      usableAssetIds: matching.filter((a) => a.usable).map((a) => a.id),
      gap: Math.max(0, shotsNeeded - matching.length),
      keywords,
    } satisfies SceneNeed;
  });

  // Queries for the scenes with the largest gaps first; at most three per scene.
  const queries: ScenePlan['queries'] = [];
  const seen = new Set<string>();
  const order = needs
    .filter((n) => n.gap > 0)
    .sort((a, b) => b.gap - a.gap || a.segmentId.localeCompare(b.segmentId));
  for (const need of order) {
    const seg = input.segments.find((s) => s.segmentId === need.segmentId)!;
    const kinds: MediaKind[] = need.kind === 'footage' ? ['video', 'image'] : ['image'];
    const candidates: [string, string][] = [];
    if (need.keywords.length)
      candidates.push([need.keywords.slice(0, 4).join(' '), 'Motif of the scene']);
    if (
      need.keywords.length &&
      place &&
      !need.keywords.some((k) => k.toLowerCase() === place.toLowerCase())
    )
      candidates.push([
        `${need.keywords.slice(0, 2).join(' ')} ${place}`,
        'Motif at the place of the topic',
      ]);
    for (const variant of seg.visualIntent?.variants ?? []) {
      const words = subjectKeywords(variant, 4);
      if (words.length)
        candidates.push([words.join(' '), 'Fallback idea of the scene: ' + variant]);
    }
    let added = 0;
    for (const [raw, reason] of candidates) {
      const text = raw.replace(/\s+/g, ' ').trim().slice(0, 200);
      if (text.length < 2 || added >= 3 || queries.length >= SCENE_SEARCH_MAX_QUERIES) continue;
      const key = text.toLowerCase() + '|' + kinds.join(',');
      if (seen.has(key)) {
        // The same query serves several scenes: reuse its id.
        const q = queries.find((x) => x.text.toLowerCase() + '|' + x.kinds.join(',') === key)!;
        if (!need.queryIds.includes(q.id)) need.queryIds.push(q.id);
        continue;
      }
      seen.add(key);
      const id = 's' + (queries.length + 1);
      queries.push({ id, text, kinds, purpose: 'visual', reason, segmentId: need.segmentId });
      need.queryIds.push(id);
      added++;
    }
  }
  return {
    version: SCENE_SEARCH_VERSION,
    scriptVersion: input.scriptVersion,
    scriptHash: input.scriptHash,
    needs,
    queries,
  };
}

export type SceneProposal<C extends RankCandidate> = RankedSuggestion<C> & { segmentId: string };

/**
 * Ranks the hits per scene (only hits of the scene's own queries), skips items already
 * approved for the project and keeps the best few per scene.
 */
export function rankSceneCandidates<C extends RankCandidate>(
  plan: ScenePlan,
  hits: readonly { queryId: string; candidate: C }[],
  topic: Pick<InitialSearchPlan, 'place' | 'event' | 'window'> | null,
  approvedKeys: ReadonlySet<string> = new Set(),
): SceneProposal<C>[] {
  const out: SceneProposal<C>[] = [];
  for (const need of plan.needs) {
    if (!need.queryIds.length) continue;
    const own = hits.filter(
      (h) =>
        need.queryIds.includes(h.queryId) &&
        !approvedKeys.has(h.candidate.provider + '\u0000' + h.candidate.providerAssetId),
    );
    const scenePlan: InitialSearchPlan = {
      version: 'initial-search-107-v1',
      topicKey: '',
      snapshotVersion: 1,
      keywords: need.keywords,
      event: topic?.event ?? null,
      place: topic?.place ?? null,
      window: topic?.window ?? null,
      queries: [],
    };
    // DEC-191: every scene needs a video. Videos ranked below the cut stay as extra proposals.
    const ranked = rankInitialCandidates(scenePlan, own);
    const extraVideos = ranked
      .slice(SCENE_SEARCH_MAX_PER_SCENE)
      .filter((r) => r.candidate.kind === 'video')
      .slice(0, SCENE_SEARCH_EXTRA_VIDEOS);
    for (const r of [...ranked.slice(0, SCENE_SEARCH_MAX_PER_SCENE), ...extraVideos])
      out.push({ ...r, segmentId: need.segmentId });
  }
  return out;
}
