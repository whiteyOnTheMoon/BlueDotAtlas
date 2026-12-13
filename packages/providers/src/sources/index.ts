// Roadmap 078+: built-in, vetted sources. Their feed address is fixed in code, so the server
// may fetch them before the generic SSRF protection for custom feeds exists (081): a fetch is
// only allowed when the stored address equals the vetted one and every redirect stays on the
// vetted hosts.
import { fetchFeed, type FeedFetchOptions } from '../rss/fetch.js';
import { FeedError, type FeedEntry, type FeedFormat, type FeedRepair } from '../rss/parse.js';
import { nasaEarthObservatorySource } from './nasa-earth-observatory.js';
import { noaaGfdlNewsSource, noaaOceanFactsSource } from './noaa.js';
import { usgsSignificantEarthquakesSource } from './usgs.js';
import { mapTopicFeed, type BuiltInItem, type TopicFeedDefinition } from './topic-feed.js';

export type BuiltInSource = TopicFeedDefinition & {
  kind: 'rss';
  map: (entries: FeedEntry[]) => { items: BuiltInItem[]; filteredOut: number };
};

const builtIn = (def: TopicFeedDefinition & { kind: 'rss' }): BuiltInSource => ({
  ...def,
  map: (entries) => mapTopicFeed(def, entries),
});

export const builtInSources: readonly BuiltInSource[] = [
  builtIn(nasaEarthObservatorySource),
  builtIn(noaaOceanFactsSource),
  builtIn(noaaGfdlNewsSource),
  builtIn(usgsSignificantEarthquakesSource),
];

export function builtInSourceFor(baseUrl: string): BuiltInSource | null {
  return builtInSources.find((s) => s.baseUrl === baseUrl) ?? null;
}

export function builtInSourceByAdapter(adapter: unknown): BuiltInSource | null {
  return builtInSources.find((s) => s.adapter === adapter) ?? null;
}

export type BuiltInFetchResult = {
  status: 'ok' | 'not_modified';
  finalUrl: string;
  etag: string | null;
  lastModified: string | null;
  items: BuiltInItem[];
  filteredOut: number;
  repairs: FeedRepair[];
  /** 084: feed format of this fetch, to detect publisher format changes. */
  format: FeedFormat | null;
};

/** Fetches a built-in source; https only and restricted to its vetted hosts. */
export async function fetchBuiltInSource(
  source: BuiltInSource,
  options: Pick<FeedFetchOptions, 'etag' | 'lastModified' | 'fetchImpl' | 'timeoutMs'> = {},
): Promise<BuiltInFetchResult> {
  const result = await fetchFeed(source.baseUrl, {
    ...options,
    assertUrl: (url) => {
      if (url.protocol !== 'https:' || !source.hosts.includes(url.hostname) || url.port) {
        throw new FeedError('url_refused');
      }
    },
  });
  if (result.status === 'not_modified') {
    return { ...result, items: [], filteredOut: 0, repairs: [], format: null };
  }
  const mapped = source.map(result.feed.entries);
  return {
    status: 'ok',
    finalUrl: result.finalUrl,
    etag: result.etag,
    lastModified: result.lastModified,
    items: mapped.items,
    filteredOut: mapped.filteredOut,
    repairs: result.feed.repairs,
    format: result.feed.format,
  };
}

export {
  isEarthObservatoryUrl,
  mapNasaEoEntries,
  NASA_EO_FEED_URL,
  NASA_EO_PAGE_PREFIX,
  nasaEarthObservatorySource,
} from './nasa-earth-observatory.js';
export type { NasaEoItem } from './nasa-earth-observatory.js';
export { noaaGfdlNewsSource, noaaOceanFactsSource } from './noaa.js';
export { USGS_SIGNIFICANT_FEED_URL, usgsSignificantEarthquakesSource } from './usgs.js';
export { filterByTopic, isSourcePage, mapTopicFeed, sourceTopics } from './topic-feed.js';
export type { BuiltInItem, SourceTopic, TopicFeedDefinition } from './topic-feed.js';
