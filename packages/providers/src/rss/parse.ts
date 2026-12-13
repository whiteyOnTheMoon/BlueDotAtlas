// Roadmap 077: RSS 2.0, RSS 1.0 (RDF) and Atom 1.0 to one normalised entry shape.
import { createHash } from 'node:crypto';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { parseFeedDate } from './dates.js';
import { canonicalUrl } from './url.js';

export type FeedFormat = 'rss2' | 'rss1' | 'atom';

export type FeedEntry = {
  /** Stable per source: hash of the publisher's id, else of the canonical URL. */
  dedupeKey: string;
  guid: string | null;
  url: string;
  title: string;
  summary: string | null;
  author: string | null;
  /** UTC ISO 8601, or null when the feed gave no readable date. */
  publishedAt: string | null;
  updatedAt: string | null;
  /** True when the feed date had no time zone and UTC was assumed. */
  dateAssumedUtc: boolean;
  /** 085: BCP 47 language tag (lower case) of the entry, else of the feed; null if unknown. */
  language: string | null;
};

export type FeedRepair = 'attribute_spacing';

export type ParsedFeed = {
  format: FeedFormat;
  title: string | null;
  /** 085: feed language (RSS `<language>`, `dc:language`, Atom `xml:lang`). */
  language: string | null;
  siteUrl: string | null;
  entries: FeedEntry[];
  /** Narrow repairs applied to an otherwise invalid document (reported to monitoring, 084). */
  repairs: FeedRepair[];
  /** Entries left out (no usable link or title), with the reason. */
  skipped: { reason: 'no_link' | 'no_title'; index: number }[];
};

export type FeedErrorCode =
  | 'parse_error'
  | 'not_a_feed'
  | 'entity_declaration'
  | 'too_many_entries'
  | 'http_error'
  | 'rate_limited'
  | 'too_large'
  | 'timeout'
  | 'network_error'
  | 'redirect_loop'
  | 'redirect_refused'
  | 'unsupported_content'
  | 'url_refused'
  | 'private_address';

/** Error with a fixed code; the message never contains feed content or URLs with secrets. */
export class FeedError extends Error {
  constructor(
    readonly code: FeedErrorCode,
    readonly detail: { status?: number; retryAfterSeconds?: number } = {},
  ) {
    super('Feed error: ' + code + (detail.status ? ' (HTTP ' + detail.status + ')' : ''));
    this.name = 'FeedError';
  }
}

export const MAX_ENTRIES = 500;
const SUMMARY_MAX = 2000;
const TITLE_MAX = 500;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  removeNSPrefix: false,
  processEntities: true,
  htmlEntities: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) => ['item', 'entry', 'link', 'category', 'author', 'dc:creator'].includes(name),
});

type Node = Record<string, unknown>;
const asNode = (v: unknown): Node | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Node) : null;
const list = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];

/** Text content of a node that may be a string or `{ '#text': ... }`. */
function text(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  const n = asNode(v);
  if (n && typeof n['#text'] === 'string') return n['#text'];
  if (n && typeof n['#text'] === 'number') return String(n['#text']);
  return null;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  // Common HTML entities in feed summaries (080: USGS writes coordinates as 10.000&deg;S).
  deg: '°',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  micro: 'µ',
  times: '×',
};

/** Plain text from feed HTML: tags removed, entities decoded, whitespace collapsed, bounded. */
export function plainText(value: string | null, max: number): string | null {
  if (!value) return null;
  const stripped = value
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
      if (e[0] === '#') {
        const code =
          e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000
          ? String.fromCodePoint(code)
          : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return null;
  return stripped.length > max ? stripped.slice(0, max - 1).trimEnd() + '…' : stripped;
}

/** 085: a BCP 47 language tag in lower case (`en`, `en-us`, `de-at`), or null. */
export function normalizeLanguage(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const tag = value.trim().replace(/_/g, '-').toLowerCase();
  return /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/.test(tag) ? tag : null;
}

function key(guid: string | null, url: string) {
  return createHash('sha256')
    .update(guid ? 'guid:' + guid : 'url:' + url)
    .digest('hex');
}

function atomLink(links: unknown[], base: string): string | null {
  const nodes = links.map(asNode).filter((n): n is Node => !!n);
  const alternate =
    nodes.find(
      (n) =>
        (n['@rel'] ?? 'alternate') === 'alternate' &&
        (!n['@type'] || /html/i.test(String(n['@type']))),
    ) ?? nodes.find((n) => (n['@rel'] ?? 'alternate') === 'alternate');
  return canonicalUrl(alternate?.['@href'], base);
}

function author(value: unknown): string | null {
  const first = list(value)[0];
  const n = asNode(first);
  return plainText(n ? (text(n.name) ?? text(n)) : text(first), 200);
}

/**
 * Parses a decoded feed document. `feedUrl` resolves relative links.
 * Throws FeedError for DTD entity declarations (entity expansion), non-feeds and broken XML.
 */
export function parseFeed(xml: string, feedUrl: string): ParsedFeed {
  if (/<!ENTITY/i.test(xml)) throw new FeedError('entity_declaration');
  const repairs: FeedRepair[] = [];
  let source = xml;
  if (XMLValidator.validate(source) !== true) {
    // Known publisher defect (seen on science.nasa.gov, 12/2026): two attributes without the
    // separating space, e.g. `xmlns:a="…"xmlns:b="…"`. Repaired inside tags only; anything
    // else that is not well-formed is refused.
    const repaired = source.replace(/<[A-Za-z][^<>]*>/g, (tag) =>
      tag.replace(/(=\s*"[^"]*"|=\s*'[^']*')(?=[A-Za-z_][\w.:-]*\s*=)/g, '$1 '),
    );
    if (repaired === source || XMLValidator.validate(repaired) !== true) {
      throw new FeedError('parse_error');
    }
    source = repaired;
    repairs.push('attribute_spacing');
  }
  let doc: Node;
  try {
    doc = parser.parse(source) as Node;
  } catch {
    throw new FeedError('parse_error');
  }
  const skipped: ParsedFeed['skipped'] = [];
  const entries: FeedEntry[] = [];
  const seen = new Set<string>();
  const push = (
    entry: Omit<FeedEntry, 'dedupeKey'> | null,
    index: number,
    reason?: 'no_link' | 'no_title',
  ) => {
    if (!entry) {
      skipped.push({ reason: reason ?? 'no_link', index });
      return;
    }
    const dedupeKey = key(entry.guid, entry.url);
    if (seen.has(dedupeKey)) return; // same story twice in one document
    seen.add(dedupeKey);
    entries.push({ dedupeKey, ...entry });
  };

  const rss = asNode(doc.rss);
  const rdf = asNode(doc['rdf:RDF']);
  const atom = asNode(doc.feed);
  let format: FeedFormat;
  let title: string | null = null;
  let siteUrl: string | null = null;
  let language: string | null = null;
  let items: unknown[];

  if (rss || rdf) {
    format = rss ? 'rss2' : 'rss1';
    const channel = asNode(rss ? rss.channel : rdf?.channel) ?? {};
    title = plainText(text(channel.title), TITLE_MAX);
    language = normalizeLanguage(text(channel.language) ?? text(channel['dc:language']));
    siteUrl = canonicalUrl(text(list(channel.link)[0]), feedUrl);
    items = list(rss ? channel.item : rdf?.item);
    if (items.length > MAX_ENTRIES) throw new FeedError('too_many_entries');
    items.forEach((raw, index) => {
      const item = asNode(raw) ?? {};
      const guidNode = item.guid;
      const guidText =
        text(guidNode)?.trim() ||
        (rdf ? (asNode(raw)?.['@rdf:about'] as string | undefined) : undefined) ||
        null;
      const permalink = asNode(guidNode)?.['@isPermaLink'] !== 'false';
      const url =
        canonicalUrl(text(list(item.link)[0]), feedUrl) ??
        (guidText && permalink ? canonicalUrl(guidText, feedUrl) : null);
      const itemTitle = plainText(text(item.title), TITLE_MAX);
      if (!url) return push(null, index, 'no_link');
      if (!itemTitle) return push(null, index, 'no_title');
      const published = parseFeedDate(text(item.pubDate) ?? text(item['dc:date']));
      push(
        {
          guid: guidText,
          url,
          title: itemTitle,
          summary: plainText(text(item.description) ?? text(item['content:encoded']), SUMMARY_MAX),
          author: author(item['dc:creator'] ?? item.author),
          publishedAt: published?.iso ?? null,
          updatedAt: null,
          dateAssumedUtc: published?.assumedUtc ?? false,
          language: normalizeLanguage(text(item['dc:language'])) ?? language,
        },
        index,
      );
    });
  } else if (atom) {
    format = 'atom';
    const base = canonicalUrl(atom['@xml:base'], feedUrl) ?? feedUrl;
    title = plainText(text(atom.title), TITLE_MAX);
    language = normalizeLanguage(atom['@xml:lang']);
    siteUrl = atomLink(list(atom.link), base);
    items = list(atom.entry);
    if (items.length > MAX_ENTRIES) throw new FeedError('too_many_entries');
    items.forEach((raw, index) => {
      const entry = asNode(raw) ?? {};
      const entryBase = canonicalUrl(entry['@xml:base'], base) ?? base;
      const url = atomLink(list(entry.link), entryBase);
      const entryTitle = plainText(text(entry.title), TITLE_MAX);
      if (!url) return push(null, index, 'no_link');
      if (!entryTitle) return push(null, index, 'no_title');
      const published = parseFeedDate(text(entry.published) ?? text(entry.updated));
      const updated = parseFeedDate(text(entry.updated));
      push(
        {
          guid: text(entry.id)?.trim() || null,
          url,
          title: entryTitle,
          summary: plainText(text(entry.summary) ?? text(entry.content), SUMMARY_MAX),
          author: author(entry.author),
          publishedAt: published?.iso ?? null,
          updatedAt: updated?.iso ?? null,
          dateAssumedUtc: published?.assumedUtc ?? false,
          language: normalizeLanguage(entry['@xml:lang']) ?? language,
        },
        index,
      );
    });
  } else {
    throw new FeedError('not_a_feed');
  }
  return { format, title, language, siteUrl, entries, repairs, skipped };
}

/** Entries not seen before, in feed order. Re-fetching the same feed adds nothing. */
export function newEntries(entries: FeedEntry[], seenKeys: ReadonlySet<string>): FeedEntry[] {
  return entries.filter((e) => !seenKeys.has(e.dedupeKey));
}
