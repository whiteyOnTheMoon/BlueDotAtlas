import type { NextRequest } from 'next/server';
import { getNewsItem, listNewsItems, parseApiUuid } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 085: read-only NewsItem API. Every item carries its provenance (source, original
 * link, publisher id, first/last fetch run); only metadata is returned.
 */
function listQuery(request: NextRequest) {
  const out: { sourceId?: string; limit: number; offset: number } = { limit: 50, offset: 0 };
  const seen = new Set<string>();
  for (const [field, value] of request.nextUrl.searchParams.entries()) {
    if (seen.has(field)) return null;
    seen.add(field);
    if (field === 'sourceId') {
      try {
        out.sourceId = parseApiUuid(value);
      } catch {
        return null;
      }
    } else if (field === 'limit' || field === 'offset') {
      if (!/^\d{1,5}$/.test(value)) return null;
      const n = Number(value);
      if (field === 'limit' && (n < 1 || n > 200)) return null;
      if (field === 'offset' && n > 10_000) return null;
      out[field] = n;
    } else return null;
  }
  return out;
}

export async function listNewsItemsRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const query = listQuery(request);
  if (!query) {
    return problem(400, 'invalid_input', 'Allowed: sourceId (uuid), limit 1–200, offset', 'query');
  }
  return databaseAction(async (connection) =>
    result({
      items: await listNewsItems(connection, query),
      limit: query.limit,
      offset: query.offset,
    }),
  );
}

export async function readNewsItemRoute(request: NextRequest, params: Promise<{ id: string }>) {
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
    const item = await getNewsItem(connection, id);
    return item ? result(item) : problem(404, 'not_found', 'Resource not found');
  });
}

export function rejectNewsItemsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
