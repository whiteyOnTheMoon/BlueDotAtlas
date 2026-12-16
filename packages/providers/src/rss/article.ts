// Roadmap 139 (DEC-171): fetch the web page of a news item so its facts can be extracted.
// Same guards as a custom feed (081): only public addresses, checked for the start URL, every
// redirect and at connect time; bounded size, time and redirects; no cookies or credentials;
// never an https → http downgrade. Only HTML is accepted. The page is read, never stored.
import { decodeFeedBytes } from './decode.js';
import { readBounded, refusedAtConnect } from './fetch.js';
import { FeedError } from './parse.js';
import { assertPublicHost, safeFeedFetch, type HostResolver } from './safe-url.js';

export type ArticleFetchOptions = {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
  resolve?: HostResolver;
  /** Tests only: skip the public-address check (the fixture server listens on loopback). */
  allowPrivateForTests?: boolean;
};

export type ArticleFetchResult = { finalUrl: string; html: string; bytes: number };

export const ARTICLE_DEFAULTS = {
  timeoutMs: 15_000,
  maxBytes: 3 * 1024 * 1024,
  maxRedirects: 5,
  userAgent: 'BlueDotAtlas-FactReader/0.1 (+https://bluedotatlas.com)',
} as const;

const HTML_TYPES = /^(text\/html|application\/xhtml\+xml)$/i;

export async function fetchArticle(
  url: string,
  options: ArticleFetchOptions = {},
): Promise<ArticleFetchResult> {
  const timeoutMs = options.timeoutMs ?? ARTICLE_DEFAULTS.timeoutMs;
  const maxBytes = options.maxBytes ?? ARTICLE_DEFAULTS.maxBytes;
  const maxRedirects = options.maxRedirects ?? ARTICLE_DEFAULTS.maxRedirects;
  const doFetch = options.fetchImpl ?? safeFeedFetch;
  const check = async (u: URL) => {
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new FeedError('url_refused');
    if (u.username || u.password) throw new FeedError('url_refused');
    if (!options.allowPrivateForTests) await assertPublicHost(u, options.resolve);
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
      await check(current);
      if (visited.has(current.href)) throw new FeedError('redirect_loop');
      visited.add(current.href);
      let response: Response;
      try {
        response = await doFetch(current.href, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            Accept: 'text/html,application/xhtml+xml;q=0.9',
            'User-Agent': ARTICLE_DEFAULTS.userAgent,
          },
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
        if (!location || hop >= maxRedirects)
          throw new FeedError(location ? 'redirect_loop' : 'redirect_refused');
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new FeedError('redirect_refused');
        }
        if (current.protocol === 'https:' && next.protocol !== 'https:')
          throw new FeedError('redirect_refused');
        current = next;
        continue;
      }
      if (response.status === 429 || response.status === 503) {
        await response.body?.cancel();
        throw new FeedError('rate_limited', { status: response.status });
      }
      if (response.status < 200 || response.status > 299) {
        await response.body?.cancel();
        throw new FeedError('http_error', { status: response.status });
      }
      const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim();
      if (!HTML_TYPES.test(type)) {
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
      return { finalUrl: current.href, html: decoded.text, bytes: bytes.byteLength };
    }
  } finally {
    clearTimeout(timer);
  }
}
