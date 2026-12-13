// Roadmap 078: NASA Earth Observatory as the first pilot source.
//
// History: earthobservatory.nasa.gov moved to science.nasa.gov/earth/earth-observatory/ in
// December 2025; its feeds moved with it (official list: science.nasa.gov/earth/earth-observatory/
// subscribe/feeds/). The "Image of the Day" feed answers with a 301 to the WordPress feed
// /feed/?science_org=19791,22453 and, as of 13.12.2026, also carries NASA Science articles from
// other areas. We therefore keep only entries whose canonical link is an Earth Observatory page.
import type { FeedEntry } from '../rss/parse.js';

export const NASA_EO_FEED_URL = 'https://science.nasa.gov/feed/earth-observatory/image-of-the-day';
export const NASA_EO_PAGE_PREFIX = 'https://science.nasa.gov/earth/earth-observatory/';

export const nasaEarthObservatorySource = {
  adapter: 'nasa-earth-observatory',
  name: 'NASA Earth Observatory – Image of the Day',
  kind: 'rss',
  baseUrl: NASA_EO_FEED_URL,
  fetchIntervalMinutes: 360,
  usageTerms:
    'NASA material is generally not subject to copyright in the US (NASA Images and Media Usage Guidelines). ' +
    'Credit "NASA Earth Observatory" and link the original page. Do not imply NASA endorsement. ' +
    'Third-party images inside articles may be copyrighted and need their own rights check before use in a video. ' +
    'Stored per entry: title, original link, publication date, author, short summary (max 600 characters).',
} as const;

export type NasaEoItem = {
  sourceAdapter: 'nasa-earth-observatory';
  dedupeKey: string;
  title: string;
  url: string;
  publishedAt: string | null;
  author: string | null;
  summary: string | null;
  credit: 'NASA Earth Observatory';
};

const SUMMARY_MAX = 600;

/** True for Earth Observatory article pages (not the section index, not other NASA areas). */
export function isEarthObservatoryUrl(url: string) {
  return url.startsWith(NASA_EO_PAGE_PREFIX) && url.length > NASA_EO_PAGE_PREFIX.length;
}

/** Field mapping: only the metadata we need; everything else in the feed is dropped. */
export function mapNasaEoEntries(entries: FeedEntry[]): {
  items: NasaEoItem[];
  filteredOut: number;
} {
  const items: NasaEoItem[] = [];
  for (const e of entries) {
    if (!isEarthObservatoryUrl(e.url)) continue;
    // WordPress appends "The post <title> appeared first on NASA Science." to every summary.
    const clean =
      e.summary?.replace(/\s*The post .* appeared first on NASA Scien[\s\S]*$/, '').trim() || null;
    const summary =
      clean && clean.length > SUMMARY_MAX ? clean.slice(0, SUMMARY_MAX - 1).trimEnd() + '…' : clean;
    items.push({
      sourceAdapter: 'nasa-earth-observatory',
      dedupeKey: e.dedupeKey,
      title: e.title,
      url: e.url,
      publishedAt: e.publishedAt,
      author: e.author,
      summary,
      credit: 'NASA Earth Observatory',
    });
  }
  return { items, filteredOut: entries.length - items.length };
}
