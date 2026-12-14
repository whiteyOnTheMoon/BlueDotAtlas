import type { MediaKind } from './media-assets.js';

/**
 * Roadmap 107 (DEC-157): the first media search of a project, straight after the topic is
 * selected and before any script scene exists. The plan is derived only from the frozen
 * topic snapshot (095): keywords from the title, the event, the place, the time window of
 * the chronology and the brief's visual needs. Plan and ranked results are stored as an
 * append-only version per project; the editor decides, nothing is imported automatically.
 */
export const INITIAL_SEARCH_VERSION = 'initial-search-107-v1';
export const INITIAL_SEARCH_MAX_QUERIES = 6;
export const INITIAL_SEARCH_PER_QUERY = 12;
export const INITIAL_SEARCH_MAX_RESULTS = 40;

export type SearchPurpose = 'topic' | 'event' | 'place' | 'visual';

export type PlannedQuery = {
  id: string;
  text: string;
  kinds: MediaKind[];
  purpose: SearchPurpose;
  reason: string;
};

export type InitialSearchPlan = {
  version: typeof INITIAL_SEARCH_VERSION;
  topicKey: string;
  snapshotVersion: number;
  keywords: string[];
  event: string | null;
  place: string | null;
  /** Years of the chronology (observation and report dates); null without dates. */
  window: { from: number; to: number } | null;
  queries: PlannedQuery[];
};

/** The parts of a research brief (093) the plan reads. */
export type PlanBrief = {
  topic: { title: string; categoryLabel: string | null; places: string[] };
  chronology: { at: string }[];
  visualIdeas: { type: string; idea: string }[];
};

const STOPWORDS = new Set(
  `a an and are as at be been by for from has have in into is it its near new of off on or
  over says said the their this to under up was were will with after before amid as about
  more than less most new update updates latest report reports data shows show`.split(/\s+/),
);

/** Event words in titles, mapped to the search term that finds footage of them. */
const EVENTS: [RegExp, string][] = [
  [/\b(hurricane|typhoon|cyclone|tropical storm)s?\b/i, 'hurricane'],
  [/\b(earthquakes?|quakes?|tremors?)\b/i, 'earthquake'],
  [/\b(volcano|volcanic|eruptions?|erupts?)\b/i, 'volcano eruption'],
  [/\btsunamis?\b/i, 'tsunami'],
  [/\b(wildfires?|bushfires?|forest fires?)\b/i, 'wildfire'],
  [/\b(floods?|flooding)\b/i, 'flood'],
  [/\bdroughts?\b/i, 'drought'],
  [/\b(heatwaves?|heat waves?)\b/i, 'heat wave'],
  [/\b(glaciers?|ice sheets?|sea ice|icebergs?)\b/i, 'glacier ice'],
  [/\b(coral|bleaching)\b/i, 'coral reef'],
  [/\b(algal|algae) blooms?\b/i, 'algal bloom'],
  [/\bdust storms?\b/i, 'dust storm'],
  [/\b(el ni[nñ]o|la ni[nñ]a)\b/i, 'el nino ocean'],
];

const clean = (s: string) =>
  s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Keywords in title order: proper nouns first, without stopwords or short tokens. */
export function titleKeywords(title: string, limit = 5): string[] {
  const words = clean(title)
    .split(' ')
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w.toLowerCase()) && !/^\d+$/.test(w));
  const seen = new Set<string>();
  const unique = words.filter((w) => {
    const k = w.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // The first word is capitalised by sentence case, so it never counts as a name
  // ("Tropical cyclone Talia" → Talia first).
  const isName = (w: string, i: number) => i > 0 && /^\p{Lu}/u.test(w);
  const proper = unique.filter((w, i) => isName(w, i));
  const rest = unique.filter((w, i) => !isName(w, i));
  return [...proper, ...rest].slice(0, limit);
}

export function eventTerm(text: string): string | null {
  for (const [re, term] of EVENTS) if (re.test(text)) return term;
  return null;
}

function yearWindow(chronology: { at: string }[]) {
  const years = chronology
    .map((c) => Date.parse(c.at))
    .filter((t) => Number.isFinite(t))
    .map((t) => new Date(t).getUTCFullYear());
  return years.length ? { from: Math.min(...years), to: Math.max(...years) } : null;
}

/** The search plan for one snapshot version. Deterministic: same snapshot, same plan. */
export function initialSearchPlan(input: {
  topicKey: string;
  snapshotVersion: number;
  brief: PlanBrief;
}): InitialSearchPlan {
  const { brief } = input;
  const keywords = titleKeywords(brief.topic.title);
  const visualText = brief.visualIdeas.map((v) => v.idea).join(' ');
  const event = eventTerm(brief.topic.title) ?? eventTerm(visualText);
  const place = brief.topic.places[0] ? clean(brief.topic.places[0]) || null : null;
  const queries: PlannedQuery[] = [];
  const add = (q: Omit<PlannedQuery, 'id'>) => {
    const text = q.text.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (text.length < 2 || queries.length >= INITIAL_SEARCH_MAX_QUERIES) return;
    if (queries.some((x) => x.text.toLowerCase() === text.toLowerCase())) return;
    queries.push({ ...q, text, id: 'q' + (queries.length + 1) });
  };
  if (keywords.length)
    add({
      text: keywords.slice(0, 4).join(' '),
      kinds: ['image', 'video'],
      purpose: 'topic',
      reason: 'Keywords of the topic title',
    });
  if (event && place)
    add({
      text: `${event} ${place}`,
      kinds: ['image', 'video'],
      purpose: 'event',
      reason: 'Event at the place of the topic',
    });
  const footage = brief.visualIdeas.find((v) => v.type === 'footage');
  if (event && footage && /satellite/i.test(footage.idea))
    add({
      text: `${event} satellite`,
      kinds: ['image', 'video'],
      purpose: 'visual',
      reason: 'Visual need of the brief: ' + footage.idea,
    });
  if (event)
    add({
      text: event,
      kinds: ['video'],
      purpose: 'event',
      reason: 'Footage of the event type',
    });
  if (place)
    add({
      text: event ? `${place} from space` : place,
      kinds: ['image'],
      purpose: 'place',
      reason: 'The place of the topic',
    });
  if (
    keywords.length > 1 &&
    place &&
    !keywords.some((k) => k.toLowerCase() === place.toLowerCase())
  )
    add({
      text: `${keywords[0]} ${place}`,
      kinds: ['image', 'video'],
      purpose: 'topic',
      reason: 'Main keyword at the place',
    });
  if (!queries.length && brief.topic.categoryLabel)
    add({
      text: brief.topic.categoryLabel,
      kinds: ['image', 'video'],
      purpose: 'topic',
      reason: 'Category of the topic',
    });
  return {
    version: INITIAL_SEARCH_VERSION,
    topicKey: input.topicKey,
    snapshotVersion: input.snapshotVersion,
    keywords,
    event,
    place,
    window: yearWindow(brief.chronology),
    queries,
  };
}

/** The candidate fields the ranking reads (a provider MediaCandidate fits). */
export type RankCandidate = {
  provider: string;
  providerAssetId: string;
  kind: MediaKind;
  title: string;
  description: string | null;
  publishedAt: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  tags: string[];
};

export type RankReason =
  | 'several_queries'
  | 'title_match'
  | 'place_match'
  | 'event_match'
  | 'full_hd'
  | 'hd'
  | 'low_resolution'
  | 'landscape'
  | 'portrait'
  | 'in_time_window'
  | 'outside_time_window'
  | 'video';

export const RANK_REASON_LABELS: Record<RankReason, string> = {
  several_queries: 'Found by several searches',
  title_match: 'Matches the topic keywords',
  place_match: 'Mentions the place',
  event_match: 'Shows the event type',
  full_hd: 'Full HD or larger',
  hd: 'HD',
  low_resolution: 'Low resolution',
  landscape: 'Landscape (16:9 film)',
  portrait: 'Portrait format',
  in_time_window: 'From the time of the event',
  outside_time_window: 'From another year',
  video: 'Moving footage',
};

export type RankedSuggestion<C extends RankCandidate> = {
  candidate: C;
  score: number;
  reasons: RankReason[];
  queryIds: string[];
};

const words = (s: string) => new Set(clean(s).toLowerCase().split(' ').filter(Boolean));

/**
 * Merges the hits of all queries (one entry per provider item) and ranks them by fit to the
 * topic, technical quality and time. Scores are 0–100; the reasons explain them.
 */
export function rankInitialCandidates<C extends RankCandidate>(
  plan: InitialSearchPlan,
  hits: readonly { queryId: string; candidate: C }[],
): RankedSuggestion<C>[] {
  const merged = new Map<string, { candidate: C; queryIds: Set<string> }>();
  for (const h of hits) {
    const key = h.candidate.provider + '\u0000' + h.candidate.providerAssetId;
    const entry = merged.get(key) ?? { candidate: h.candidate, queryIds: new Set<string>() };
    entry.queryIds.add(h.queryId);
    merged.set(key, entry);
  }
  const keywords = plan.keywords.map((k) => k.toLowerCase());
  const placeWords = plan.place ? [...words(plan.place)] : [];
  const eventWords = plan.event ? [...words(plan.event)] : [];
  const ranked = [...merged.values()].map(({ candidate: c, queryIds }) => {
    const reasons: RankReason[] = [];
    const text = words([c.title, c.description ?? '', c.tags.join(' ')].join(' '));
    let score = 0;
    const coverage = Math.min(queryIds.size, 3);
    score += 8 * coverage;
    if (queryIds.size > 1) reasons.push('several_queries');
    const kwHits = keywords.filter((k) => text.has(k)).length;
    if (kwHits) {
      score += Math.min(24, 8 * kwHits);
      reasons.push('title_match');
    }
    if (placeWords.length && placeWords.every((w) => text.has(w))) {
      score += 12;
      reasons.push('place_match');
    }
    // Synonyms count too: a "cyclone" item shows a "hurricane" event.
    const itemEvent = eventTerm([c.title, c.description ?? '', c.tags.join(' ')].join(' '));
    if (
      plan.event &&
      (itemEvent === plan.event || (eventWords.length && eventWords.some((w) => text.has(w))))
    ) {
      score += 10;
      reasons.push('event_match');
    }
    const edge = Math.min(c.width ?? 0, c.height ?? 0);
    const long = Math.max(c.width ?? 0, c.height ?? 0);
    if (long >= 1920 && edge >= 1080) {
      score += 14;
      reasons.push('full_hd');
    } else if (long >= 1280 && edge >= 720) {
      score += 8;
      reasons.push('hd');
    } else if (c.width && c.height) reasons.push('low_resolution');
    if (c.width && c.height) {
      if (c.width >= c.height) {
        score += 6;
        reasons.push('landscape');
      } else reasons.push('portrait');
    }
    if (plan.window && c.publishedAt && Number.isFinite(Date.parse(c.publishedAt))) {
      const y = new Date(c.publishedAt).getUTCFullYear();
      if (y >= plan.window.from - 1 && y <= plan.window.to + 1) {
        score += 10;
        reasons.push('in_time_window');
      } else reasons.push('outside_time_window');
    }
    if (c.kind === 'video') {
      score += 6;
      reasons.push('video');
    }
    return {
      candidate: c,
      score: Math.min(100, score),
      reasons,
      queryIds: [...queryIds].sort(),
    };
  });
  return ranked
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.candidate.provider.localeCompare(b.candidate.provider) ||
        a.candidate.providerAssetId.localeCompare(b.candidate.providerAssetId),
    )
    .slice(0, INITIAL_SEARCH_MAX_RESULTS);
}
