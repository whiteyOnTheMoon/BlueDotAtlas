// Roadmap 078/079: shared shape for built-in feed sources. Every item carries the adapter id
// (source ID) and a topic area, so entries can be filtered by topic and never mix sources.
import type { FeedEntry } from '../rss/parse.js';

export const sourceTopics = ['earth', 'ocean', 'climate', 'weather'] as const;
export type SourceTopic = (typeof sourceTopics)[number];

export type BuiltInItem = {
  sourceAdapter: string;
  topic: SourceTopic;
  dedupeKey: string;
  title: string;
  url: string;
  publishedAt: string | null;
  author: string | null;
  summary: string | null;
  credit: string;
  /** 085: publisher id, last update and language, for provenance. */
  guid: string | null;
  updatedAt: string | null;
  language: string | null;
};

export type TopicFeedDefinition = {
  adapter: string;
  name: string;
  topic: SourceTopic;
  baseUrl: string;
  hosts: readonly string[];
  fetchIntervalMinutes: number;
  usageTerms: string;
  credit: string;
  /** Only entries whose canonical link starts with one of these prefixes are kept. */
  pagePrefixes: readonly string[];
  /** Publisher boilerplate removed from summaries (e.g. WordPress "The post … appeared first on"). */
  summaryBoilerplate?: RegExp;
};

export const SUMMARY_MAX = 600;

export function isSourcePage(def: Pick<TopicFeedDefinition, 'pagePrefixes'>, url: string) {
  return def.pagePrefixes.some((prefix) => url.startsWith(prefix) && url.length > prefix.length);
}

/** Field mapping shared by all built-ins: only the metadata we need. */
export function mapTopicFeed(
  def: TopicFeedDefinition,
  entries: FeedEntry[],
): { items: BuiltInItem[]; filteredOut: number } {
  const items: BuiltInItem[] = [];
  for (const e of entries) {
    if (!isSourcePage(def, e.url)) continue;
    const clean =
      (def.summaryBoilerplate
        ? e.summary?.replace(def.summaryBoilerplate, '')
        : e.summary
      )?.trim() || null;
    const summary =
      clean && clean.length > SUMMARY_MAX ? clean.slice(0, SUMMARY_MAX - 1).trimEnd() + '…' : clean;
    items.push({
      sourceAdapter: def.adapter,
      topic: def.topic,
      dedupeKey: e.dedupeKey,
      title: e.title,
      url: e.url,
      publishedAt: e.publishedAt,
      author: e.author,
      summary,
      credit: def.credit,
      guid: e.guid,
      updatedAt: e.updatedAt,
      language: e.language,
    });
  }
  return { items, filteredOut: entries.length - items.length };
}

/** Items of one topic area; optional source IDs narrow further. Order is kept. */
export function filterByTopic(
  items: readonly BuiltInItem[],
  topic: SourceTopic,
  adapters?: readonly string[],
): BuiltInItem[] {
  return items.filter(
    (item) => item.topic === topic && (!adapters || adapters.includes(item.sourceAdapter)),
  );
}
