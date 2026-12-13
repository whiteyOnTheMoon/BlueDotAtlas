import type { NextRequest } from 'next/server';
import { getTopicCluster, listTopicClusters, parseApiUuid } from '@bluedotatlas/db/api';
import { PLACES } from '@bluedotatlas/core/clustering';
import { isTopicCategory, type TopicCategory } from '@bluedotatlas/core/taxonomy';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 086: read-only topic cluster API. A cluster groups news items about the same event;
 * every member says why it was linked, and the cluster lists near misses it was kept apart from.
 */
function listQuery(request: NextRequest) {
  const out: {
    minItems: number;
    limit: number;
    offset: number;
    category?: TopicCategory;
    place?: string;
    sort?: 'recent' | 'score';
  } = { minItems: 1, limit: 50, offset: 0 };
  const seen = new Set<string>();
  for (const [field, value] of request.nextUrl.searchParams.entries()) {
    if (seen.has(field)) return null;
    seen.add(field);
    // Roadmap 088: filter by topic category and by place (incl. everything inside it).
    if (field === 'category') {
      if (!isTopicCategory(value)) return null;
      out.category = value;
      continue;
    }
    // Roadmap 089: sort by scorecard.
    if (field === 'sort') {
      if (value !== 'recent' && value !== 'score') return null;
      out.sort = value;
      continue;
    }
    if (field === 'place') {
      if (!Object.hasOwn(PLACES, value)) return null;
      out.place = value;
      continue;
    }
    if (!['minItems', 'limit', 'offset'].includes(field) || !/^\d{1,5}$/.test(value)) return null;
    const n = Number(value);
    if (field === 'minItems' && (n < 1 || n > 100)) return null;
    if (field === 'limit' && (n < 1 || n > 200)) return null;
    if (field === 'offset' && n > 10_000) return null;
    out[field as 'minItems' | 'limit' | 'offset'] = n;
  }
  return out;
}

export async function listTopicClustersRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const query = listQuery(request);
  if (!query) {
    return problem(
      400,
      'invalid_input',
      'Allowed: category, place, sort (recent|score), minItems 1–100, limit 1–200, offset',
      'query',
    );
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
