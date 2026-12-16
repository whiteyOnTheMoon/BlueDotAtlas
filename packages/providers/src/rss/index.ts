// Roadmap 077: RSS/Atom adapter. Server/worker only (uses node:crypto and network).
export { charsetFromContentType, decodeFeedBytes } from './decode.js';
export type { DecodedFeed } from './decode.js';
export { parseFeedDate } from './dates.js';
export type { ParsedDate } from './dates.js';
export { canonicalUrl } from './url.js';
export {
  FeedError,
  MAX_ENTRIES,
  newEntries,
  normalizeLanguage,
  parseFeed,
  plainText,
} from './parse.js';
export type { FeedEntry, FeedErrorCode, FeedFormat, ParsedFeed } from './parse.js';
export { FEED_DEFAULTS, fetchFeed } from './fetch.js';
export type { FeedFetchOptions, FeedFetchResult } from './fetch.js';
export {
  assertPublicHost,
  checkFeedUrl,
  fetchCustomFeed,
  isPublicAddress,
  safeFeedFetch,
} from './safe-url.js';
export type { CustomFeedOptions, FeedUrlProblem, HostResolver } from './safe-url.js';
export { ARTICLE_DEFAULTS, fetchArticle } from './article.js';
export type { ArticleFetchOptions, ArticleFetchResult } from './article.js';
