// Roadmap 082: credential service for API sources.
//
// - Keys live only on the server, as environment variables named by the source's key
//   reference (`BDA_SOURCE_…`). The database and every API response carry the NAME only.
// - A key is tested against a vetted API provider (fixed host, fixed test endpoint, known
//   auth scheme). The result is a status, the HTTP status, the duration and the quota the
//   provider reports. The key value never leaves this module: not in results, errors or logs.
// - Only vetted providers are tested, so a key is never sent to an address an administrator
//   typed in.
export const credentialStatuses = [
  'valid',
  'invalid',
  'missing',
  'rate_limited',
  'unreachable',
  'unexpected_response',
] as const;
export type CredentialStatus = (typeof credentialStatuses)[number];

export type ApiProvider = {
  adapter: string;
  name: string;
  /** Sources whose address is on one of these hosts (https) use this provider. */
  hosts: readonly string[];
  /** Test endpoint; cheap and side-effect free. */
  testUrl: string;
  auth: { type: 'query'; param: string } | { type: 'header'; header: string; prefix?: string };
  /** Response headers with the remaining and total request quota. */
  quotaHeaders?: { remaining: string; limit: string };
  usageTerms: string;
};

export const nasaApiProvider = {
  adapter: 'nasa-api',
  name: 'NASA Open APIs (api.nasa.gov)',
  hosts: ['api.nasa.gov'],
  testUrl: 'https://api.nasa.gov/planetary/apod',
  auth: { type: 'query', param: 'api_key' },
  quotaHeaders: { remaining: 'x-ratelimit-remaining', limit: 'x-ratelimit-limit' },
  usageTerms:
    'NASA Open APIs: free key from api.nasa.gov, hourly request limit per key (shown after a test). ' +
    'NASA content is generally not copyrighted; credit NASA and check third-party credits per item. ' +
    'The key stays on the server and is referenced by name only.',
} as const satisfies ApiProvider;

export const apiProviders: readonly ApiProvider[] = [nasaApiProvider];

const KEY_REF = /^BDA_SOURCE_[A-Z0-9]+(_[A-Z0-9]+)*$/;

/** The provider for a source address, or null (https and exact host only). */
export function apiProviderFor(baseUrl: string): ApiProvider | null {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  return apiProviders.find((p) => p.hosts.includes(url.hostname)) ?? null;
}

/**
 * Reads the key for a reference from the server environment. Only `BDA_SOURCE_…` names are
 * read, so a reference can never point at another server secret (database, session, …).
 */
export function resolveCredential(
  ref: string | null,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!ref || !KEY_REF.test(ref)) return null;
  const value = env[ref];
  return value && value.trim() ? value.trim() : null;
}

export type CredentialTestResult = {
  status: CredentialStatus;
  provider: string;
  checkedAt: string;
  durationMs: number;
  httpStatus: number | null;
  quota: { remaining: number; limit: number } | null;
};

function quotaFrom(provider: ApiProvider, headers: Headers): CredentialTestResult['quota'] {
  if (!provider.quotaHeaders) return null;
  const remaining = headers.get(provider.quotaHeaders.remaining);
  const limit = headers.get(provider.quotaHeaders.limit);
  if (!remaining || !limit || !/^\d+$/.test(remaining) || !/^\d+$/.test(limit)) return null;
  return { remaining: Number(remaining), limit: Number(limit) };
}

export type CredentialTestOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
};

/** Tests a key against the provider's fixed endpoint. Never throws; never returns the key. */
export async function testApiCredential(
  provider: ApiProvider,
  key: string | null,
  options: CredentialTestOptions = {},
): Promise<CredentialTestResult> {
  const now = options.now ?? Date.now;
  const started = now();
  const base = {
    provider: provider.adapter,
    checkedAt: new Date(started).toISOString(),
  };
  if (!key) {
    return { ...base, status: 'missing', durationMs: 0, httpStatus: null, quota: null };
  }
  const url = new URL(provider.testUrl);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (provider.auth.type === 'query') url.searchParams.set(provider.auth.param, key);
  else headers[provider.auth.header] = (provider.auth.prefix ?? '') + key;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  try {
    let response: Response;
    try {
      response = await (options.fetchImpl ?? fetch)(url.href, {
        method: 'GET',
        headers,
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
      });
    } catch {
      return {
        ...base,
        status: 'unreachable',
        durationMs: now() - started,
        httpStatus: null,
        quota: null,
      };
    }
    await response.body?.cancel().catch(() => undefined);
    const quota = quotaFrom(provider, response.headers);
    // The key gateway reports the quota only for keys it accepted. A server error from the
    // service behind it (e.g. 503) therefore still means: the key is valid.
    const status: CredentialStatus =
      response.status >= 200 && response.status <= 299
        ? 'valid'
        : response.status === 401 || response.status === 403
          ? 'invalid'
          : response.status === 429
            ? 'rate_limited'
            : response.status >= 500 && quota
              ? 'valid'
              : 'unexpected_response';
    return {
      ...base,
      status,
      durationMs: now() - started,
      httpStatus: response.status,
      quota,
    };
  } finally {
    clearTimeout(timer);
  }
}
