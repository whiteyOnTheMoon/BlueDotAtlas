import type { NextRequest } from 'next/server';
import { sourceWarnings } from '@bluedotatlas/core/sources';
import {
  builtInSourceByAdapter,
  builtInSourceFor,
  builtInSources,
  fetchBuiltInSource,
} from '@bluedotatlas/providers/sources';
import {
  apiProviderFor,
  resolveCredential,
  testApiCredential,
} from '@bluedotatlas/providers/credentials';
import {
  assertPublicHost,
  checkFeedUrl,
  FeedError,
  fetchCustomFeed,
  type FeedUrlProblem,
} from '@bluedotatlas/providers/rss';
import {
  createSource,
  getSource,
  listSources,
  parseApiUuid,
  recordSourceSuccess,
  sourceHealth,
  SourceRefused,
  SourceValidationError,
  updateSource,
  type SourceDto,
} from '@bluedotatlas/db/api';
import { sameOrigin } from './admin-auth';
import { summarize } from './sources-health-084';
import { adminGate, boundedBody, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 076: news source register API. Admin session and same origin for every
 * change; responses carry only `SourceDto` (key reference name, never a value).
 */
function withWarnings(source: SourceDto) {
  const builtIn = builtInSourceFor(source.baseUrl);
  const provider = source.kind === 'api' ? apiProviderFor(source.baseUrl) : null;
  return {
    ...source,
    builtIn: builtIn
      ? { adapter: builtIn.adapter, name: builtIn.name, topic: builtIn.topic }
      : null,
    // 082: whether the referenced key exists on the server. Never the value.
    credential:
      source.kind === 'api'
        ? {
            provider: provider ? { adapter: provider.adapter, name: provider.name } : null,
            configured: resolveCredential(source.apiKey.ref) !== null,
          }
        : null,
    warnings: sourceWarnings(source, new Date(), {
      liveTest: !!builtIn || source.kind === 'rss' || !!provider,
    }),
  };
}

export async function jsonBody(
  request: NextRequest,
): Promise<{ json: unknown } | { response: Response }> {
  if (!sameOrigin(request)) {
    return { response: problem(403, 'forbidden_origin', 'Same-origin request required') };
  }
  if (request.nextUrl.searchParams.size) {
    return {
      response: problem(400, 'invalid_input', 'Mutation does not accept query parameters', 'query'),
    };
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return {
      response: problem(415, 'unsupported_media_type', 'Content-Type application/json required'),
    };
  }
  let body: string | null;
  try {
    body = await boundedBody(request);
  } catch {
    return { response: problem(400, 'invalid_json', 'Invalid JSON body') };
  }
  if (body === null) {
    return { response: problem(413, 'body_too_large', 'Request body exceeds 8192 bytes') };
  }
  try {
    return { json: JSON.parse(body) };
  } catch {
    return { response: problem(400, 'invalid_json', 'Invalid JSON body') };
  }
}

/** Field names only; the submitted values are never echoed. */
function refusal(error: unknown) {
  if (error instanceof SourceValidationError) {
    return problem(400, 'invalid_input', 'Invalid source', error.fields.join(','));
  }
  if (error instanceof SourceRefused) {
    return error.reason === 'not_found'
      ? problem(404, 'not_found', 'Resource not found')
      : problem(409, 'name_taken', 'A source with this name already exists', 'name');
  }
  return null;
}

/** `{ "builtIn": "<adapter>" }` adds a vetted source with its fixed definition (inactive). */
function builtInInput(json: unknown): unknown {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return json;
  const keys = Object.keys(json);
  if (keys.length !== 1 || keys[0] !== 'builtIn') return json;
  const def = builtInSourceByAdapter((json as { builtIn: unknown }).builtIn);
  if (!def) return { builtIn: true }; // refused as unknownField
  return {
    name: def.name,
    kind: def.kind,
    baseUrl: def.baseUrl,
    fetchIntervalMinutes: def.fetchIntervalMinutes,
    usageTerms: def.usageTerms,
  };
}

const URL_PROBLEMS: Record<FeedUrlProblem, string> = {
  invalid: 'The address is not a valid URL',
  scheme: 'Only http and https addresses are allowed',
  credentials: 'Addresses with user name or password are not allowed',
  port: 'Only the standard ports 80 and 443 are allowed',
  internal_host: 'Internal host names (localhost, .local, .internal …) are not allowed',
  private_address: 'The address points to a private or reserved network',
};

/**
 * Roadmap 081: SSRF check for an address an administrator typed in. Built-in addresses are
 * vetted in code. Returns a 400 problem (field baseUrl, fixed reason) or null.
 */
async function unsafeAddress(input: unknown): Promise<Response | null> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = (input as { baseUrl?: unknown }).baseUrl;
  if (typeof raw !== 'string' || builtInSourceFor(raw.trim())) return null;
  const check = checkFeedUrl(raw.trim());
  let reason: FeedUrlProblem | null = check.ok ? null : check.problem;
  if (check.ok) {
    try {
      await assertPublicHost(check.url);
    } catch (error) {
      if (!(error instanceof FeedError)) throw error;
      // A name that does not resolve now is saved; every fetch checks again at connect time.
      reason = error.code === 'private_address' ? 'private_address' : null;
    }
  }
  return reason ? problem(400, 'unsafe_url', URL_PROBLEMS[reason], 'baseUrl') : null;
}

async function sourceId(params: Promise<{ id: string }>) {
  try {
    return parseApiUuid((await params).id);
  } catch {
    return null;
  }
}

export async function listSourcesRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const query = [...request.nextUrl.searchParams.entries()];
  const activeOnly = query.length === 1 && query[0]?.[0] === 'active' && query[0][1] === 'true';
  if (query.length && !activeOnly) {
    return problem(400, 'invalid_input', 'Only active=true is supported', 'query');
  }
  return databaseAction(async (connection) => {
    const items = (await listSources(connection, { activeOnly })).map(withWarnings);
    const all = activeOnly ? await listSources(connection) : items;
    return result({
      items,
      builtIns: builtInSources.map((b) => ({
        adapter: b.adapter,
        name: b.name,
        topic: b.topic,
        baseUrl: b.baseUrl,
        added: all.some((s) => s.baseUrl === b.baseUrl),
      })),
    });
  });
}

export async function createSourceRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const input = builtInInput(body.json);
  const unsafe = await unsafeAddress(input);
  if (unsafe) return unsafe;
  return databaseAction(async (connection) => {
    try {
      const source = await createSource(connection, input);
      return result(withWarnings(source), 201, { Location: '/api/v1/sources/' + source.id });
    } catch (error) {
      const answer = refusal(error);
      if (answer) return answer;
      throw error;
    }
  });
}

export async function readSourceRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Detail route does not accept query parameters', 'query');
  }
  const id = await sourceId(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  return databaseAction(async (connection) => {
    const source = await getSource(connection, id);
    return source ? result(withWarnings(source)) : problem(404, 'not_found', 'Resource not found');
  });
}

export async function patchSourceRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = await sourceId(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const unsafe = await unsafeAddress(body.json);
  if (unsafe) return unsafe;
  return databaseAction(async (connection) => {
    try {
      return result(withWarnings(await updateSource(connection, id, body.json)));
    } catch (error) {
      const answer = refusal(error);
      if (answer) return answer;
      throw error;
    }
  });
}

export function rejectSourceCollectionMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectSourceDetailMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, PATCH');
}

/**
 * Roadmap 078/081/082: live test. Built-in sources fetch their vetted address on their vetted hosts.
 * Custom RSS sources (081) are fetched with the SSRF protection on every hop and at connect time,
 * plus the size, time and content-type limits. API sources (082) test their server-side key
 * against a vetted provider; the answer has status, HTTP status, duration and quota, never the key.
 * A successful fetch records `last_success_at`. Errors carry the fixed feed error code only.
 */
export async function testSourceRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (!sameOrigin(request)) return problem(403, 'forbidden_origin', 'Same-origin request required');
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Mutation does not accept query parameters', 'query');
  }
  const id = await sourceId(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  return databaseAction(async (connection) => {
    const source = await getSource(connection, id);
    if (!source) return problem(404, 'not_found', 'Resource not found');
    const builtIn = builtInSourceFor(source.baseUrl);
    if (!builtIn && source.kind === 'api') {
      // 082: keys are only ever sent to a vetted provider's fixed test endpoint.
      const provider = apiProviderFor(source.baseUrl);
      if (!provider) {
        return problem(
          409,
          'live_test_unavailable',
          'No vetted API provider for this address; only the configuration can be checked',
        );
      }
      const credential = await testApiCredential(provider, resolveCredential(source.apiKey.ref));
      return result({ credential, source: withWarnings(source) });
    }
    const checkedAt = new Date();
    try {
      const fetched = builtIn
        ? await fetchBuiltInSource(builtIn)
        : await customFeed(source.baseUrl);
      await recordSourceSuccess(connection, id, checkedAt);
      const updated = await getSource(connection, id);
      return result({
        checkedAt: checkedAt.toISOString(),
        status: fetched.status,
        finalUrl: fetched.finalUrl,
        total: fetched.items.length,
        filteredOut: fetched.filteredOut,
        repairs: fetched.repairs,
        items: fetched.items.slice(0, 5).map(({ title, url, publishedAt, author }) => ({
          title,
          url,
          publishedAt,
          author,
        })),
        source: updated ? withWarnings(updated) : null,
      });
    } catch (error) {
      if (error instanceof FeedError) {
        return result(
          {
            error: {
              code: 'fetch_failed',
              message: 'The source did not deliver a usable feed',
              details: {
                feedError: error.code,
                ...(error.detail.status ? { status: error.detail.status } : {}),
              },
            },
          },
          502,
        );
      }
      throw error;
    }
  });
}

/** 081: a custom feed mapped to the same item shape as built-ins (no topic, no page filter). */
async function customFeed(baseUrl: string) {
  const fetched = await fetchCustomFeed(baseUrl);
  if (fetched.status === 'not_modified') {
    return { ...fetched, items: [], filteredOut: 0, repairs: [] };
  }
  return {
    status: fetched.status,
    finalUrl: fetched.finalUrl,
    items: fetched.feed.entries,
    filteredOut: 0,
    repairs: fetched.feed.repairs,
  };
}

export function rejectSourceTestMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}

/** Roadmap 084: health of every source (state, last success, runs, error codes). */
export async function sourceHealthRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Health route does not accept query parameters', 'query');
  }
  return databaseAction(async (connection) => result(summarize(await sourceHealth(connection, 5))));
}

export function rejectSourceHealthMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
