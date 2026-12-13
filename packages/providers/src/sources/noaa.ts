// Roadmap 079: NOAA feeds, one source ID per feed and topic area.
//
// Checked on 13.12.2026 against NOAA's official feed list (www.noaa.gov/rss-feeds and
// oceanservice.noaa.gov/rss.html):
// - www.noaa.gov topic feeds (/taxonomy/term/<id>/feed: Climate 283, Ocean 259, Hurricanes 131 …)
//   answer 403 from CloudFront to an identified automated feed reader. We do not disguise the
//   client; these feeds stay unused until NOAA allows them.
// - NOS News (oceanservice.noaa.gov/rss/nosnews.xml) is not well-formed XML (an <item> opened
//   twice) and is refused by the parser; its newest entry is from spring 2026.
// - "Explore" and "nosimages" are no longer updated (2015/2020).
// Used: Ocean Facts (topic ocean) and GFDL News (topic climate). Weather feeds of the National
// Hurricane Center live on www.nhc.noaa.gov, which this project's sandbox does not reach yet.
import type { TopicFeedDefinition } from './topic-feed.js';

const NOAA_TERMS =
  'Works of NOAA employees are US government works and generally in the public domain; credit "NOAA" ' +
  '(and the office named below) and link the original page. Do not imply NOAA endorsement. Images credited ' +
  'to third parties need their own rights check before use in a video. Stored per entry: title, original link, ' +
  'publication date, author, short summary (max 600 characters).';

export const noaaOceanFactsSource = {
  adapter: 'noaa-ocean-facts',
  name: 'NOAA Ocean Service – Ocean Facts',
  topic: 'ocean',
  kind: 'rss',
  baseUrl: 'https://oceanservice.noaa.gov/rss/oceanfacts.xml',
  hosts: ['oceanservice.noaa.gov'],
  fetchIntervalMinutes: 1440,
  credit: 'NOAA National Ocean Service',
  pagePrefixes: ['https://oceanservice.noaa.gov/facts/'],
  usageTerms:
    NOAA_TERMS + ' Office: NOAA National Ocean Service. Explainer articles, updated irregularly.',
} as const satisfies TopicFeedDefinition & { kind: 'rss' };

export const noaaGfdlNewsSource = {
  adapter: 'noaa-gfdl-news',
  name: 'NOAA GFDL – Climate research news',
  topic: 'climate',
  kind: 'rss',
  baseUrl: 'https://www.gfdl.noaa.gov/news/feed/',
  hosts: ['www.gfdl.noaa.gov'],
  fetchIntervalMinutes: 1440,
  credit: 'NOAA Geophysical Fluid Dynamics Laboratory',
  pagePrefixes: ['https://www.gfdl.noaa.gov/news/'],
  summaryBoilerplate: /\s*The post .* appeared first on [\s\S]*$/,
  usageTerms:
    NOAA_TERMS +
    ' Office: NOAA Geophysical Fluid Dynamics Laboratory (GFDL). Research news, a few posts per year.',
} as const satisfies TopicFeedDefinition & { kind: 'rss' };
