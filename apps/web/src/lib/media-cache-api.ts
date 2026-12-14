import type { NextRequest } from 'next/server';
import { mediaCacheStatuses, type MediaCacheStatus } from '@bluedotatlas/core/media-cache';
import { listMediaCache, MediaAssetNotFound, requestMediaCache } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 105 (DEC-155): the media cache. GET lists entries (optional `status`) with counts;
 * POST `{ assetIds }` requests provider files (again): ready and running entries are left as
 * they are, failed and expired ones are queued again. Admin only.
 */
const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

export async function listMediaCacheRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const params = request.nextUrl.searchParams;
  if ([...params.keys()].some((k) => k !== 'status') || params.getAll('status').length > 1)
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  const status = params.get('status');
  if (status !== null && !mediaCacheStatuses.includes(status as MediaCacheStatus))
    return problem(400, 'invalid_input', 'Unknown cache status', 'status');
  return databaseAction(async (connection) =>
    result(await listMediaCache(connection, (status as MediaCacheStatus | null) ?? undefined)),
  );
}

export async function requestMediaCacheRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  const ids = json?.assetIds;
  if (
    !json ||
    typeof json !== 'object' ||
    Array.isArray(json) ||
    Object.keys(json).join() !== 'assetIds' ||
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 50 ||
    ids.some((id) => typeof id !== 'string' || !UUID.test(id)) ||
    new Set(ids).size !== ids.length
  ) {
    return problem(400, 'invalid_input', 'Expected { "assetIds": [1–50 asset ids] }', 'assetIds');
  }
  return databaseAction(async (connection) => {
    try {
      return result(await requestMediaCache(connection, ids as string[]), 202);
    } catch (error) {
      if (error instanceof MediaAssetNotFound)
        return problem(404, 'asset_not_found', 'Media asset not found', 'assetIds');
      throw error;
    }
  });
}

export function rejectMediaCacheMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
