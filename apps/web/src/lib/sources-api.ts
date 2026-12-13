import type { NextRequest } from 'next/server';
import { sourceWarnings } from '@bluedotatlas/core/sources';
import {
  createSource,
  getSource,
  listSources,
  parseApiUuid,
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
const withWarnings = (source: SourceDto) => ({ ...source, warnings: sourceWarnings(source) });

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
  return databaseAction(async (connection) =>
    result({ items: (await listSources(connection, { activeOnly })).map(withWarnings) }),
  );
}

export async function createSourceRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  return databaseAction(async (connection) => {
    try {
      const source = await createSource(connection, body.json);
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
