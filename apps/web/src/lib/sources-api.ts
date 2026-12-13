import type { NextRequest } from 'next/server';
import { sourceWarnings } from '@bluedotatlas/core/sources';
import {
  builtInSourceByAdapter,
  builtInSourceFor,
  builtInSources,
  fetchBuiltInSource,
} from '@bluedotatlas/providers/sources';
import { FeedError } from '@bluedotatlas/providers/rss';
import {
  createSource,
  getSource,
  listSources,
  parseApiUuid,
  recordSourceSuccess,
  SourceRefused,
  SourceValidationError,
  updateSource,
  type SourceDto,
} from '@bluedotatlas/db/api';
import { sameOrigin } from './admin-auth';
import { adminGate, boundedBody, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 076: news source register API. Admin session and same origin for every
 * change; responses carry only `SourceDto` (key reference name, never a value).
 */
function withWarnings(source: SourceDto) {
  const builtIn = builtInSourceFor(source.baseUrl);
  return {
    ...source,
    builtIn: builtIn
      ? { adapter: builtIn.adapter, name: builtIn.name, topic: builtIn.topic }
      : null,
    warnings: sourceWarnings(source, new Date(), { liveTest: !!builtIn }),
  };
}

async function jsonBody(request: NextRequest): Promise<{ json: unknown } | { response: Response }> {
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
  return databaseAction(async (connection) => {
    try {
      const source = await createSource(connection, builtInInput(body.json));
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
 * Roadmap 078: live test for built-in sources only. The stored address must equal the vetted
 * one; the fetch stays on the vetted hosts. Custom sources answer 409 until 081.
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
    if (!builtIn) {
      return problem(
        409,
        'live_test_unavailable',
        'Live tests for custom sources arrive with the safe URL check (081)',
      );
    }
    const checkedAt = new Date();
    try {
      const fetched = await fetchBuiltInSource(builtIn);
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

export function rejectSourceTestMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
