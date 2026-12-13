// Roadmap 080: USGS significant earthquakes (Atom), topic earth.
//
// Checked on 13.12.2026 (see docs/product/usgs-esa-copernicus-080.md):
// - USGS publishes real-time earthquake feeds in Atom, GeoJSON, KML and CSV under
//   earthquake.usgs.gov/earthquakes/feed/v1.0/. We use the Atom feed of "significant" events of
//   the past 30 days: few entries, each one is newsworthy, and it fits the existing RSS/Atom
//   adapter (077) without a second parser.
// - Each entry links to the USGS event page (/earthquakes/eventpage/<event id>). Its <updated>
//   date is the time USGS last revised the event, so an entry can reappear with a newer date;
//   the stable Atom <id> is the dedupe key.
// - ESA and Copernicus were examined as well; they are documented but not activated in 080
//   because their reuse terms could not be confirmed from the project's environment.
import type { TopicFeedDefinition } from './topic-feed.js';

export const USGS_SIGNIFICANT_FEED_URL =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_month.atom';

export const usgsSignificantEarthquakesSource = {
  adapter: 'usgs-significant-earthquakes',
  name: 'USGS – Significant earthquakes (30 days)',
  topic: 'earth',
  kind: 'rss',
  baseUrl: USGS_SIGNIFICANT_FEED_URL,
  hosts: ['earthquake.usgs.gov'],
  fetchIntervalMinutes: 60,
  credit: 'U.S. Geological Survey',
  pagePrefixes: ['https://earthquake.usgs.gov/earthquakes/eventpage/'],
  usageTerms:
    'USGS-authored or produced data and information are in the U.S. public domain; credit ' +
    '"U.S. Geological Survey" and link the USGS event page. Do not imply USGS endorsement. Event data ' +
    'are preliminary and revised by USGS; show the update date. Maps or photos credited to third parties ' +
    'need their own rights check before use in a video. Stored per entry: title (magnitude and place), ' +
    'original link, update date, short summary (max 600 characters). Feed updated every few minutes; ' +
    'polled hourly.',
} as const satisfies TopicFeedDefinition & { kind: 'rss' };
