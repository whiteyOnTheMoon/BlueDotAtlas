// Roadmap 098: shared, bounded HTTP for media providers. https only, fixed host allowlist per
// provider (also for every redirect), no cookies, time and size limits, typed errors. Keys are
// passed in by the adapter and never appear in errors.
import { createHash } from 'node:crypto';
import { MediaProviderError } from './errors.js';
import type { ByteSink, DownloadResult, ProviderContext } from './types.js';

export const MEDIA_HTTP_DEFAULTS = {
  timeoutMs: 15_000,
  /** JSON answers (search, details). */
  maxJsonBytes: 2 * 1024 * 1024,
  /** Downloads: 105 may pass a smaller limit per kind. */
  maxDownloadBytes: 500 * 1024 * 1024,
  maxRedirects: 3,
  userAgent: 'BlueDotAtlas-MediaLibrary/0.1 (+https://bluedotatlas.com)',
} as const;

type RequestOptions = {
  hosts: readonly string[];
  headers?: Record<string, string>;
  maxBytes?: number;
  accept?: string;
};

function retryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Math.min(Number(value), 86_400);
  const at = Date.parse(value);
  return Number.isNaN(at)
    ? undefined
    : Math.max(0, Math.min(Math.round((at - Date.now()) / 1000), 86_400));
}

/** Refuses anything but https on an allowed host (no credentials, no port). */
export function assertProviderUrl(provider: string, raw: string | URL, hosts: readonly string[]) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MediaProviderError(provider, 'host_refused');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !hosts.includes(url.hostname)
  ) {
    throw new MediaProviderError(provider, 'host_refused');
  }
  return url;
}

async function open(
  provider: string,
  start: string,
  ctx: ProviderContext,
  options: RequestOptions,
  signal: AbortSignal,
): Promise<{ response: Response; url: URL }> {
  let current = assertProviderUrl(provider, start, options.hosts);
  for (let hop = 0; ; hop++) {
    let response: Response;
    try {
      response = await ctx.fetchImpl(current.href, {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        signal,
        headers: {
          'User-Agent': ctx.userAgent,
          ...(options.accept ? { Accept: options.accept } : {}),
          ...options.headers,
        },
      });
    } catch {
      throw new MediaProviderError(provider, signal.aborted ? 'timeout' : 'unreachable');
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location || hop >= MEDIA_HTTP_DEFAULTS.maxRedirects) {
        throw new MediaProviderError(provider, 'http_error', { status: response.status });
      }
      current = assertProviderUrl(provider, new URL(location, current), options.hosts);
      continue;
    }
    if (response.status >= 200 && response.status <= 299) return { response, url: current };
    await response.body?.cancel();
    const status = response.status;
    if (status === 401 || status === 403)
      throw new MediaProviderError(provider, 'unauthorized', { status });
    if (status === 404 || status === 410)
      throw new MediaProviderError(provider, 'not_found', { status });
    if (status === 400 || status === 422)
      throw new MediaProviderError(provider, 'invalid_query', { status });
    if (status === 429 || status === 503) {
      const after = retryAfter(response.headers.get('retry-after'));
      throw new MediaProviderError(provider, 'rate_limited', {
        status,
        ...(after !== undefined ? { retryAfterSeconds: after } : {}),
      });
    }
    throw new MediaProviderError(provider, 'http_error', { status });
  }
}

async function stream(
  provider: string,
  response: Response,
  maxBytes: number,
  onChunk: (chunk: Uint8Array) => void | Promise<void>,
  signal: AbortSignal,
) {
  const declared = response.headers.get('content-length');
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    await response.body?.cancel();
    throw new MediaProviderError(provider, 'too_large');
  }
  if (!response.body) return 0;
  const reader = response.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new MediaProviderError(provider, 'too_large');
      }
      await onChunk(value);
    }
  } catch (error) {
    if (error instanceof MediaProviderError) throw error;
    throw new MediaProviderError(provider, signal.aborted ? 'timeout' : 'unreachable');
  }
  return size;
}

function withTimeout<T>(ctx: ProviderContext, work: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ctx.timeoutMs);
  return work(controller.signal).finally(() => clearTimeout(timer));
}

/** GET a JSON document from an allowed host. */
export function fetchProviderJson<T = unknown>(
  provider: string,
  url: string,
  ctx: ProviderContext,
  options: RequestOptions,
): Promise<T> {
  return withTimeout(ctx, async (signal) => {
    const { response } = await open(
      provider,
      url,
      ctx,
      { accept: 'application/json', ...options },
      signal,
    );
    const chunks: Uint8Array[] = [];
    await stream(
      provider,
      response,
      options.maxBytes ?? MEDIA_HTTP_DEFAULTS.maxJsonBytes,
      (c) => {
        chunks.push(c);
      },
      signal,
    );
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
    } catch {
      throw new MediaProviderError(provider, 'unexpected_response');
    }
  });
}

/** Stream a file from an allowed host into `sink`, hashing it on the way (SHA-256). */
export function downloadToSink(
  provider: string,
  renditionId: string,
  url: string,
  sink: ByteSink,
  ctx: ProviderContext,
  options: RequestOptions,
): Promise<DownloadResult> {
  return withTimeout(ctx, async (signal) => {
    const { response, url: finalUrl } = await open(provider, url, ctx, options, signal);
    const hash = createHash('sha256');
    const size = await stream(
      provider,
      response,
      options.maxBytes ?? MEDIA_HTTP_DEFAULTS.maxDownloadBytes,
      async (chunk) => {
        hash.update(chunk);
        await sink(chunk);
      },
      signal,
    );
    if (size === 0) throw new MediaProviderError(provider, 'unexpected_response');
    return {
      provider,
      renditionId,
      url: finalUrl.href,
      mimeType: (response.headers.get('content-type') ?? '').split(';')[0]!.trim() || null,
      sizeBytes: size,
      sha256: hash.digest('hex'),
    };
  });
}
