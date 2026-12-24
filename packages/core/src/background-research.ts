/**
 * Roadmap 139 (DEC-180): background research for a topic.
 *
 * News pages tell what happened; a documentary also has to explain what drought is, how it
 * is measured and why it matters. This pass reads explainer pages of trusted institutions
 * and extracts general background facts with the same verbatim-quote check as the news facts
 * (DEC-171). Pages come from three places, in this order: pages the editor enters, pages the
 * LLM suggests for this topic (institution sites only, each one really read before it is
 * used) and a short curated list per event type. Background facts are stored as claims of
 * kind `context`: the outline (114) uses them for the context and science chapters.
 */
import type { ClaimInput, EvidenceInput } from './claims.js';
import { articlePublisher, isPrimaryPage, type ExtractedFact } from './fact-extraction.js';
import { canonicalLink, hostInstitution } from './independence.js';

export const BACKGROUND_VERSION = 'background-139-v1';
/** Readable pages per run, pages tried at most, facts kept at most, own URLs at most. */
export const BACKGROUND_MAX_PAGES = 5;
export const BACKGROUND_MAX_ATTEMPTS = 10;
export const BACKGROUND_MAX_FACTS = 15;
export const BACKGROUND_MAX_OWN_URLS = 5;

/**
 * Explainer pages per event type (088 keys). Short on purpose and checked by hand: the LLM
 * suggestions and the editor's own pages are the main source.
 */
export const BACKGROUND_PAGES: Record<string, string[]> = {
  drought: [
    'https://www.noaa.gov/education/resource-collections/freshwater/water-cycle',
    'https://www.cpc.ncep.noaa.gov/products/Drought/',
  ],
  heatwave: ['https://www.noaa.gov/education/resource-collections/climate/climate-change-impacts'],
  tropical_cyclone: [
    'https://www.noaa.gov/education/resource-collections/weather-atmosphere/hurricanes',
    'https://www.noaa.gov/explainers/explainer-understanding-hurricane-hazards',
  ],
  tsunami: ['https://www.noaa.gov/explainers/science-behind-tsunamis'],
  tornado: ['https://www.noaa.gov/education/resource-collections/weather-atmosphere/tornadoes'],
  flood: ['https://www.noaa.gov/education/resource-collections/freshwater/water-cycle'],
};

export type BackgroundPage = { url: string; origin: 'own' | 'suggested' | 'curated' };

/** An http(s) URL in canonical form, or null. */
function cleanUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const url = raw.trim();
  if (url.length > 500 || !/^https?:\/\//i.test(url)) return null;
  return canonicalLink(url) ? url : null;
}

/**
 * The pages to try, in order: own (any http(s) page), suggested (institution sites only, 087)
 * and curated. Duplicates are dropped by canonical link; at most BACKGROUND_MAX_ATTEMPTS.
 */
export function backgroundCandidates(input: {
  own?: readonly string[];
  suggested?: readonly string[];
  eventType?: string | null;
  /** Pages already read for this topic (159): skipped unless the editor enters them. */
  known?: readonly string[];
}): BackgroundPage[] {
  const seen = new Set<string>();
  const known = new Set(
    (input.known ?? []).map((u) => canonicalLink(u)).filter((k): k is string => !!k),
  );
  const out: BackgroundPage[] = [];
  const add = (raw: unknown, origin: BackgroundPage['origin']) => {
    const url = cleanUrl(raw);
    if (!url) return;
    if (origin !== 'own' && hostInstitution(url) === null) return;
    const key = canonicalLink(url)!;
    if (seen.has(key) || (origin !== 'own' && known.has(key))) return;
    seen.add(key);
    out.push({ url, origin });
  };
  for (const u of (input.own ?? []).slice(0, BACKGROUND_MAX_OWN_URLS)) add(u, 'own');
  for (const u of input.suggested ?? []) add(u, 'suggested');
  for (const u of BACKGROUND_PAGES[input.eventType ?? ''] ?? []) add(u, 'curated');
  return out.slice(0, BACKGROUND_MAX_ATTEMPTS);
}

/** Suggests explainer pages for a topic. Every page is read before it is used. */
export const BACKGROUND_PAGES_PROMPT = {
  id: 'background.pages',
  version: '1.1',
  system: [
    'You suggest explainer pages for the background of an Earth-science documentary.',
    'Only pages on these sites: nasa.gov, noaa.gov, weather.gov, drought.gov, climate.gov, usgs.gov, esa.int, copernicus.eu, eumetsat.int, wmo.int, ipcc.ch.',
    'Pick stable pages that explain the phenomenon in general: what it is, how it works, how it is measured, what it causes, how it is changing. Education pages, explainers, "what is" pages and science overviews; no news articles.',
    'Only URLs you are confident exist; they will be checked. At most 8.',
    'Never suggest a page from the list of pages already read; look for other aspects of the topic instead (causes, measurement, impacts, history, outlook).',
    'Answer with JSON only: {"pages": [{"url": string, "explains": string}]}.',
  ].join('\n'),
  user: 'Topic: {{topic}}\n\nEvent type: {{eventType}}\n\nPlaces: {{places}}\n\nReport titles:\n{{titles}}\n\nPages already read:\n{{known}}',
  temperature: 0.2,
  maxOutputTokens: 2048,
  thinkingBudget: 512,
  json: true,
} as const;

export function backgroundPagesPromptInput(
  topic: {
    label: string;
    eventType: string | null;
    places: readonly string[];
    members: readonly { title: string }[];
  },
  known: readonly string[] = [],
) {
  return {
    known: known.length ? known.slice(0, 30).join('\n') : '(none)',
    topic: topic.label,
    eventType: topic.eventType ?? 'unknown',
    places: topic.places.length ? topic.places.join(', ') : 'unknown',
    titles: topic.members
      .slice(0, 8)
      .map((m) => '- ' + m.title)
      .join('\n'),
  };
}

/** The URLs of a suggestion answer; anything malformed yields none (never repaired). */
export function suggestedPagesFromModel(raw: string): string[] {
  try {
    const json = JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')) as {
      pages?: unknown;
    };
    if (!Array.isArray(json.pages)) return [];
    return json.pages
      .slice(0, 8)
      .map((p) => (p && typeof p === 'object' ? (p as { url?: unknown }).url : null))
      .filter((u): u is string => typeof u === 'string');
  } catch {
    return [];
  }
}

/**
 * Extracts background facts. The answer format and every check are those of the news fact
 * extraction (DEC-171): a verbatim quote from one paragraph, every number in the quote.
 */
export const BACKGROUND_FACTS_PROMPT = {
  id: 'claims.background',
  version: '1.0',
  system: [
    'You extract background facts from explainer pages of science institutions for an Earth-science documentary.',
    'Background means what a viewer needs to understand the topic in general: definitions, how the process works, causes and connections, how it is measured or observed, typical impacts, long-term trends and history.',
    'Not the news of one single event.',
    'Use ONLY the numbered paragraphs given. Never add knowledge, numbers, dates or places of your own.',
    'Each fact: one clear, self-contained English sentence ("statement"), plus a verbatim quote of the paragraph that states it.',
    'The quote must be copied exactly, character for character, from ONE paragraph (20–500 characters). Every number in the statement must appear in the quote.',
    'kind is always "context"; value and unit are null; observedAt and observedUntil only when the paragraph states a date (YYYY-MM-DD), else null.',
    'Prefer facts that explain causes, mechanisms and consequences. Skip navigation text, image credits, contact details and duplicates. At most 15 facts.',
    'Answer with JSON only: {"facts": [{"article": "A1", "paragraph": 3, "quote": string, "statement": string, "kind": "context", "value": null, "unit": null, "observedAt": string|null, "observedUntil": string|null}]}.',
  ].join('\n'),
  user: 'Topic: {{topic}}\n\nPages:\n{{articles}}',
  temperature: 0.1,
  maxOutputTokens: 6144,
  thinkingBudget: 512,
  json: true,
} as const;

/**
 * The claim to store for a checked background fact: always `context`, never a key figure (a
 * background number does not lead the film). Primary pages confirm it, as for news (087).
 */
export function backgroundClaimForFact(
  fact: ExtractedFact,
  topicKey: string,
  generationId: string,
): { claim: ClaimInput; evidence: EvidenceInput; status: 'supported' | 'unverified' } {
  const primary = isPrimaryPage(fact.article.url);
  return {
    claim: {
      topicKey,
      projectId: null,
      statement: fact.statement,
      kind: 'context',
      keyFigure: false,
      value: null,
      unit: null,
      observedAt: fact.observedAt,
      observedUntil: fact.observedUntil,
      status: 'unverified',
      confidence: 'medium',
      uncertaintyNote: null,
    },
    evidence: {
      kind: primary ? 'primary' : 'secondary',
      stance: 'supports',
      newsItemId: null,
      url: fact.article.url,
      publisher: fact.article.publisher.slice(0, 200),
      locator: `paragraph ${fact.paragraph}`,
      excerpt: fact.quote.slice(0, 500),
      publishedAt: null,
      updatedAt: null,
      dataAsOf: null,
      reportedValue: null,
      note: `Background page (${BACKGROUND_FACTS_PROMPT.id} ${BACKGROUND_FACTS_PROMPT.version}, generation ${generationId}); quote checked against the page text.`,
    },
    status: primary ? 'supported' : 'unverified',
  };
}

/** Publisher of a background page: the institution behind its host, else the host. */
export function backgroundPublisher(url: string): string {
  let host = url;
  try {
    host = new (globalThis as unknown as { URL: new (u: string) => { hostname: string } }).URL(url)
      .hostname;
  } catch {
    /* keep the raw URL */
  }
  return articlePublisher(url, host.replace(/^www\./, ''));
}

/** The <title> of a page as plain text (max 200 characters), or null. */
export function pageTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const t = m?.[1]
    ?.replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? t.slice(0, 200) : null;
}
