// Roadmap 078: NASA Earth Observatory as the first pilot source.
//
// History: earthobservatory.nasa.gov moved to science.nasa.gov/earth/earth-observatory/ in
// December 2025; its feeds moved with it (official list: science.nasa.gov/earth/earth-observatory/
// subscribe/feeds/). The "Image of the Day" feed answers with a 301 to the WordPress feed
// /feed/?science_org=19791,22453 and, as of 13.12.2026, also carries NASA Science articles from
// other areas. We therefore keep only entries whose canonical link is an Earth Observatory page.
import type { FeedEntry } from '../rss/parse.js';
import {
  isSourcePage,
  mapTopicFeed,
  type BuiltInItem,
  type TopicFeedDefinition,
} from './topic-feed.js';

export const NASA_EO_FEED_URL = 'https://science.nasa.gov/feed/earth-observatory/image-of-the-day';
export const NASA_EO_PAGE_PREFIX = 'https://science.nasa.gov/earth/earth-observatory/';

export const nasaEarthObservatorySource = {
  adapter: 'nasa-earth-observatory',
  name: 'NASA Earth Observatory – Image of the Day',
  topic: 'earth',
  kind: 'rss',
  baseUrl: NASA_EO_FEED_URL,
  hosts: ['science.nasa.gov'],
  fetchIntervalMinutes: 360,
  credit: 'NASA Earth Observatory',
  pagePrefixes: [NASA_EO_PAGE_PREFIX],
  summaryBoilerplate: /\s*The post .* appeared first on NASA Scien[\s\S]*$/,
  usageTerms:
    'NASA material is generally not subject to copyright in the US (NASA Images and Media Usage Guidelines). ' +
    'Credit "NASA Earth Observatory" and link the original page. Do not imply NASA endorsement. ' +
    'Third-party images inside articles may be copyrighted and need their own rights check before use in a video. ' +
    'Stored per entry: title, original link, publication date, author, short summary (max 600 characters).',
} as const satisfies TopicFeedDefinition & { kind: 'rss' };

export type NasaEoItem = BuiltInItem;

/** True for Earth Observatory article pages (not the section index, not other NASA areas). */
export function isEarthObservatoryUrl(url: string) {
  return isSourcePage(nasaEarthObservatorySource, url);
}

export function mapNasaEoEntries(entries: FeedEntry[]) {
  return mapTopicFeed(nasaEarthObservatorySource, entries);
}
