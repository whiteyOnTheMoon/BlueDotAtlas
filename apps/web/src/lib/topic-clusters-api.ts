import type { NextRequest } from 'next/server';
import { getTopicCluster, listTopicClusters, parseApiUuid } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 086: read-only topic cluster API. A cluster groups news items about the same event;
 * every member says why it was linked, and the cluster lists near misses it was kept apart from.
 */
function listQuery(request: NextRequest) {
  const out = { minItems: 1, limit: 50, offset: 0 };
  const seen = new Set<string>();
  for (const [field, value] of request.nextUrl.searchParams.entries()) {
    if (seen.has(field) || !(field in out) || !/^\d{1,5}$/.test(value)) return null;
    seen.add(field);
    const n = Number(value);
    if (field === 'minItems' && (n < 1 || n > 100)) return null;
    if (field === 'limit' && (n < 1 || n > 200)) return null;
    if (field === 'offset' && n > 10_000) return null;
    out[field as keyof typeof out] = n;
  }
  return out;
}

export async function listTopicClustersRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const query = listQuery(request);
  if (!query) {
    return problem(400, 'invalid_input', 'Allowed: minItems 1–100, limit 1–200, offset', 'query');
  }
  return databaseAction(async (connection) =>
    result({ clusters: await listTopicClusters(connection, query), ...query }),
  );
}

export async function readTopicClusterRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Detail route does not accept query parameters', 'query');
  }
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  }
  return databaseAction(async (connection) => {
    const cluster = await getTopicCluster(connection, id);
    return cluster ? result(cluster) : problem(404, 'not_found', 'Resource not found');
  });
}

export function rejectTopicClustersMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
