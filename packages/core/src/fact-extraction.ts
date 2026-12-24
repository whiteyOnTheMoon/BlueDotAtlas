/**
 * Roadmap 139 (DEC-171): automatic fact extraction for a topic.
 *
 * The pages of a topic's reports are read as plain paragraphs. The LLM proposes facts, each
 * with a verbatim quote from one numbered paragraph. Every proposal is then checked here,
 * deterministically, against the real page text: the quote must occur in that page, every
 * number of the statement and the value must occur in the quote. Anything else is rejected
 * with a reason — the model can suggest, but only text that is really on the page becomes a
 * claim. Evidence from the originating institution's own site (087) counts as primary.
 */
import { claimKinds, type ClaimInput, type ClaimKind, type EvidenceInput } from './claims.js';
import { INSTITUTIONS } from './clustering.js';
import { hostInstitution } from './independence.js';

export const FACT_EXTRACTION_VERSION = 'fact-extraction-139-v1';
/** At most this many pages per run; the most authoritative (institution sites) first. */
export const FACT_MAX_ARTICLES = 3;
export const FACT_MAX_FACTS = 12;
const MAX_PARAGRAPHS = 80;
const MAX_ARTICLE_CHARS = 30_000;
const QUOTE_MIN = 20;
const QUOTE_MAX = 500;

export const FACT_EXTRACTION_PROMPT = {
  id: 'claims.extract',
  version: '1.0',
  system: [
    'You extract checkable facts from news and science pages for an Earth-science documentary.',
    'Use ONLY the numbered paragraphs given. Never add knowledge, numbers, dates or places of your own.',
    'Each fact: one clear, self-contained English sentence ("statement"), plus a verbatim quote of the paragraph that states it.',
    'The quote must be copied exactly, character for character, from ONE paragraph (20–500 characters). Every number in the statement must appear in the quote.',
    'kind: measurement (a measured or counted number; then value and unit are required), event (something that happened), attribution (who said or found what), context (background), forecast (an expectation or projection).',
    'observedAt / observedUntil: the date or period the fact is about (YYYY-MM-DD), only when the paragraph states it; otherwise null. Not the publication date.',
    'Prefer facts with numbers, dates, places and causes. Skip opinions, image credits, navigation text and duplicates. At most 12 facts.',
    'Answer with JSON only: {"facts": [{"article": "A1", "paragraph": 3, "quote": string, "statement": string, "kind": string, "value": number|null, "unit": string|null, "observedAt": string|null, "observedUntil": string|null}]}.',
  ].join('\n'),
  user: 'Topic: {{topic}}\n\nPages:\n{{articles}}',
  temperature: 0.1,
  maxOutputTokens: 4096,
  thinkingBudget: 512,
  json: true,
} as const;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  deg: '°',
  minus: '−',
  times: '×',
  percnt: '%',
  middot: '·',
  shy: '',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : ' ';
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function stripTags(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The readable paragraphs of an HTML page: scripts, styles, navigation, header, footer,
 * sidebars and forms are dropped; inside <article> (else <main>, else <body>) every <p> of
 * at least 40 characters and every list item of at least 20 is kept, in page order.
 */
export function articleParagraphs(html: string): string[] {
  let doc = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|noscript|svg|template|iframe|nav|header|footer|aside|form|button|select)\b[\s\S]*?<\/\1\s*>/gi,
      ' ',
    );
  for (const tag of ['article', 'main', 'body']) {
    const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*)<\\/${tag}\\s*>`, 'i').exec(doc);
    if (m && /<p\b/i.test(m[1]!)) {
      doc = m[1]!;
      break;
    }
  }
  const out: string[] = [];
  let total = 0;
  const seen = new Set<string>();
  for (const m of doc.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const text = stripTags(m[2]!);
    const min = m[1]!.toLowerCase() === 'p' ? 40 : 20;
    if (text.length < min || seen.has(text)) continue;
    seen.add(text);
    if (total + text.length > MAX_ARTICLE_CHARS) break;
    out.push(text);
    total += text.length;
    if (out.length >= MAX_PARAGRAPHS) break;
  }
  return out;
}

export type FactArticle = {
  /** "A1", "A2" … in prompt order. */
  ref: string;
  url: string;
  newsItemId: string | null;
  title: string;
  publisher: string;
  publishedAt: string | null;
  paragraphs: string[];
};

/** Institution sites (087) first, then newest; at most FACT_MAX_ARTICLES. */
export function chooseArticles<
  T extends { originalUrl: string; publishedAt: string | null; newsItemId: string },
>(members: T[]): T[] {
  const seen = new Set<string>();
  return [...members]
    .filter((m) => {
      if (seen.has(m.originalUrl)) return false;
      seen.add(m.originalUrl);
      return /^https?:\/\//i.test(m.originalUrl);
    })
    .sort(
      (a, b) =>
        Number(hostInstitution(b.originalUrl) !== null) -
          Number(hostInstitution(a.originalUrl) !== null) ||
        (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') ||
        a.newsItemId.localeCompare(b.newsItemId),
    )
    .slice(0, FACT_MAX_ARTICLES);
}

/** Publisher of a page: the institution behind its host (087), else the feed's name. */
export function articlePublisher(url: string, sourceName: string): string {
  const inst = hostInstitution(url);
  return inst ? (INSTITUTIONS[inst]?.label ?? inst.toUpperCase()) : sourceName;
}

export function factPromptInput(topic: string, articles: FactArticle[]) {
  return {
    topic,
    articles: articles
      .map(
        (a) =>
          `[${a.ref}] ${a.title} — ${a.publisher}${a.publishedAt ? ', published ' + a.publishedAt.slice(0, 10) : ''}\n` +
          a.paragraphs.map((p, i) => `${a.ref} ¶${i + 1}: ${p}`).join('\n'),
      )
      .join('\n\n'),
  };
}

export type ExtractedFact = {
  article: FactArticle;
  paragraph: number;
  quote: string;
  statement: string;
  kind: ClaimKind;
  value: number | null;
  unit: string | null;
  observedAt: string | null;
  observedUntil: string | null;
};

export type RejectedFact = { index: number; reason: string };

/** Lower case, one kind of quote mark and dash, single spaces: for "does it occur" checks. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/­/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Numbers as written, without thousands separators: "1,200.5" → "1200.5". */
export function numbersIn(s: string): string[] {
  return [...s.matchAll(/\d+(?:[,.]\d+)*/g)].map((m) => {
    const raw = m[0];
    // A comma followed by exactly three digits is a thousands separator.
    const plain = raw.replace(/,(?=\d{3}(?:\D|$))/g, '');
    return plain.replace(',', '.').replace(/\.0+$/, '');
  });
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function isoDate(v: unknown): string | null | undefined {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !DATE.test(v)) return undefined;
  const t = Date.parse(v + 'T00:00:00Z');
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

/**
 * Parses and checks the model answer against the real pages. Malformed answers yield no
 * facts (never repaired); single bad proposals are rejected with a reason.
 */
export function factsFromModel(
  raw: string,
  articles: FactArticle[],
  options: { maxFacts?: number } = {},
): { ok: true; facts: ExtractedFact[]; rejected: RejectedFact[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
  } catch {
    return { ok: false, error: 'not JSON' };
  }
  const list = (parsed as { facts?: unknown })?.facts;
  if (!Array.isArray(list)) return { ok: false, error: 'missing "facts" array' };
  const byRef = new Map(articles.map((a) => [a.ref, a]));
  const facts: ExtractedFact[] = [];
  const rejected: RejectedFact[] = [];
  const seen = new Set<string>();
  list.slice(0, 30).forEach((item, index) => {
    const reject = (reason: string) => rejected.push({ index, reason });
    if (typeof item !== 'object' || item === null) return reject('not an object');
    const f = item as Record<string, unknown>;
    const article = typeof f.article === 'string' ? byRef.get(f.article) : undefined;
    if (!article) return reject('unknown article');
    const statement =
      typeof f.statement === 'string' ? f.statement.replace(/\s+/g, ' ').trim() : '';
    if (statement.length < 10 || statement.length > 400) return reject('statement length');
    const quote = typeof f.quote === 'string' ? f.quote.replace(/\s+/g, ' ').trim() : '';
    if (quote.length < QUOTE_MIN || quote.length > QUOTE_MAX) return reject('quote length');
    const kind = claimKinds.find((k) => k === f.kind);
    if (!kind) return reject('unknown kind');
    // The quote must really be on the page: in the named paragraph, else in another one.
    const nq = normalizeText(quote);
    const named = Number.isInteger(f.paragraph) ? (f.paragraph as number) : 0;
    let paragraph = 0;
    if (named >= 1 && named <= article.paragraphs.length) {
      if (normalizeText(article.paragraphs[named - 1]!).includes(nq)) paragraph = named;
    }
    if (!paragraph) {
      const at = article.paragraphs.findIndex((p) => normalizeText(p).includes(nq));
      if (at < 0) return reject('quote not found on the page');
      paragraph = at + 1;
    }
    const quoted = new Set(numbersIn(quote));
    if (numbersIn(statement).some((n) => !quoted.has(n)))
      return reject('number in the statement is not in the quote');
    let value: number | null = null;
    if (f.value !== null && f.value !== undefined) {
      if (typeof f.value !== 'number' || !Number.isFinite(f.value)) return reject('value');
      if (!quoted.has(numbersIn(String(f.value))[0] ?? '')) return reject('value not in the quote');
      value = f.value;
    }
    if (kind === 'measurement' && value === null) return reject('measurement without value');
    const unit = typeof f.unit === 'string' && f.unit.trim() ? f.unit.trim().slice(0, 40) : null;
    const observedAt = isoDate(f.observedAt);
    const observedUntil = isoDate(f.observedUntil);
    if (observedAt === undefined || observedUntil === undefined) return reject('date format');
    if (observedUntil && (!observedAt || observedUntil < observedAt)) return reject('period order');
    const key = normalizeText(statement);
    if (seen.has(key)) return reject('duplicate');
    if (facts.length >= (options.maxFacts ?? FACT_MAX_FACTS)) return reject('limit reached');
    seen.add(key);
    facts.push({
      article,
      paragraph,
      quote,
      statement,
      kind,
      value,
      unit,
      observedAt,
      observedUntil,
    });
  });
  return { ok: true, facts, rejected };
}

/** Evidence from the originating institution's own site is primary (087), else secondary. */
export function isPrimaryPage(url: string): boolean {
  return hostInstitution(url) !== null;
}

/**
 * The claim and evidence to store for a checked fact, plus the status to set once the
 * evidence is attached. A new claim always starts `unverified` (090); it becomes
 * `supported` only on a primary page — secondary facts stay unverified for review (092).
 */
export function claimForFact(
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
      kind: fact.kind,
      keyFigure: fact.kind === 'measurement',
      value: fact.value,
      unit: fact.unit,
      observedAt: fact.observedAt,
      observedUntil: fact.observedUntil,
      status: 'unverified',
      confidence: 'medium',
      uncertaintyNote: null,
    },
    evidence: {
      kind: primary ? 'primary' : 'secondary',
      stance: 'supports',
      newsItemId: fact.article.newsItemId,
      url: fact.article.url,
      publisher: fact.article.publisher.slice(0, 200),
      locator: `paragraph ${fact.paragraph}`,
      excerpt: fact.quote.slice(0, QUOTE_MAX),
      publishedAt: fact.article.publishedAt,
      updatedAt: null,
      dataAsOf: null,
      reportedValue: fact.value,
      note: `Extracted automatically (${FACT_EXTRACTION_PROMPT.id} ${FACT_EXTRACTION_PROMPT.version}, generation ${generationId}); quote checked against the page text.`,
    },
    status: primary ? 'supported' : 'unverified',
  };
}
