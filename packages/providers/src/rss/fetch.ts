// Roadmap 077: fetch a feed with bounded redirects, size and time, plus conditional
// requests (ETag / Last-Modified). No cookies, no credentials, no retries here:
// retry and back-off belong to the scheduler (083), private-address checks to 081.
import { decodeFeedBytes } from './decode.js';
import { FeedError, parseFeed, type ParsedFeed } from './parse.js';

export type FeedFetchOptions = {
  etag?: string | null;
  lastModified?: string | null;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  /** Injected for tests and for 081's address checks. */
  fetchImpl?: typeof fetch;
  /** Called for the start URL and every redirect target; throw to refuse (081 plugs in here). */
  assertUrl?: (url: URL) => void | Promise<void>;
};

export type FeedFetchResult =
  | { status: 'not_modified'; finalUrl: string; etag: string | null; lastModified: string | null }
  | {
      status: 'ok';
      finalUrl: string;
      etag: string | null;
      lastModified: string | null;
      charset: string;
      bytes: number;
      feed: ParsedFeed;
    };

export const FEED_DEFAULTS = {
  timeoutMs: 15_000,
  maxBytes: 5 * 1024 * 1024,
  maxRedirects: 5,
  userAgent: 'BlueDotAtlas-FeedReader/0.1 (+https://bluedotatlas.com)',
} as const;

const FEED_TYPES =
  /^(application\/(rss|atom|rdf|xml)(\+xml)?|text\/xml|application\/x-rss\+xml|text\/plain)$/i;

function defaultAssert(url: URL) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new FeedError('url_refused');
  if (url.username || url.password) throw new FeedError('url_refused');
}

/** 081: the safe fetch refuses non-public addresses at connect time with this code. */
export function refusedAtConnect(error: unknown): boolean {
  for (let e = error, depth = 0; e && depth < 5; depth++) {
    if ((e as { code?: unknown }).code === 'EPRIVATEADDRESS') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

function retryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Math.min(Number(value), 86_400);
  const at = Date.parse(value);
  return Number.isNaN(at)
    ? undefined
    : Math.max(0, Math.min(Math.round((at - Date.now()) / 1000), 86_400));
}

export async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = response.headers.get('content-length');
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    await response.body?.cancel();
    throw new FeedError('too_large');
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new FeedError('too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function fetchFeed(
  url: string,
  options: FeedFetchOptions = {},
): Promise<FeedFetchResult> {
  const timeoutMs = options.timeoutMs ?? FEED_DEFAULTS.timeoutMs;
  const maxBytes = options.maxBytes ?? FEED_DEFAULTS.maxBytes;
  const maxRedirects = options.maxRedirects ?? FEED_DEFAULTS.maxRedirects;
  const doFetch = options.fetchImpl ?? fetch;
  const assertUrl = async (u: URL) => {
    defaultAssert(u);
    await options.assertUrl?.(u);
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current: URL;
    try {
      current = new URL(url);
    } catch {
      throw new FeedError('url_refused');
    }
    const visited = new Set<string>();
    for (let hop = 0; ; hop++) {
      await assertUrl(current);
      if (visited.has(current.href)) throw new FeedError('redirect_loop');
      visited.add(current.href);
      const headers: Record<string, string> = {
        Accept:
          'application/rss+xml, application/atom+xml, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.8',
        'User-Agent': options.userAgent ?? FEED_DEFAULTS.userAgent,
      };
      // Validators belong to the original address only.
      if (hop === 0 && options.etag) headers['If-None-Match'] = options.etag;
      if (hop === 0 && options.lastModified) headers['If-Modified-Since'] = options.lastModified;
      let response: Response;
      try {
        response = await doFetch(current.href, {
          method: 'GET',
          redirect: 'manual',
          headers,
          signal: controller.signal,
          credentials: 'omit',
        });
      } catch (error) {
        if (controller.signal.aborted) throw new FeedError('timeout');
        throw new FeedError(refusedAtConnect(error) ? 'private_address' : 'network_error');
      }

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) throw new FeedError('redirect_refused', { status: response.status });
        if (hop >= maxRedirects) throw new FeedError('redirect_loop');
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new FeedError('redirect_refused', { status: response.status });
        }
        // Never downgrade from https to http.
        if (current.protocol === 'https:' && next.protocol !== 'https:') {
          throw new FeedError('redirect_refused', { status: response.status });
        }
        current = next;
        continue;
      }

      const etag = response.headers.get('etag');
      const lastModified = response.headers.get('last-modified');
      if (response.status === 304) {
        await response.body?.cancel();
        return {
          status: 'not_modified',
          finalUrl: current.href,
          etag: etag ?? options.etag ?? null,
          lastModified: lastModified ?? options.lastModified ?? null,
        };
      }
      if (response.status === 429 || response.status === 503) {
        await response.body?.cancel();
        const after = retryAfter(response.headers.get('retry-after'));
        throw new FeedError('rate_limited', {
          status: response.status,
          ...(after !== undefined ? { retryAfterSeconds: after } : {}),
        });
      }
      if (response.status < 200 || response.status > 299) {
        await response.body?.cancel();
        throw new FeedError('http_error', { status: response.status });
      }
      const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim();
      if (type && !FEED_TYPES.test(type)) {
        await response.body?.cancel();
        throw new FeedError('unsupported_content', { status: response.status });
      }
      let bytes: Uint8Array;
      try {
        bytes = await readBounded(response, maxBytes);
      } catch (error) {
        if (error instanceof FeedError) throw error;
        throw new FeedError(controller.signal.aborted ? 'timeout' : 'network_error');
      }
      const decoded = decodeFeedBytes(bytes, response.headers.get('content-type'));
      const feed = parseFeed(decoded.text, current.href);
      return {
        status: 'ok',
        finalUrl: current.href,
        etag,
        lastModified,
        charset: decoded.charset,
        bytes: bytes.byteLength,
        feed,
      };
    }
  } finally {
    clearTimeout(timer);
  }
}
