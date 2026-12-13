import { NextResponse, type NextRequest } from 'next/server';
import {
  buildResearchBrief,
  researchBriefMarkdown,
  type ResearchBrief,
} from '@bluedotatlas/core/research-brief';
import { getTopicCluster, listClaims, openDatabase, parseApiUuid } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 093: research brief of a topic, as `research-brief.v1` JSON (Script Studio), as
 * Markdown, and for the admin view. Built on read from the cluster and its reviewed claims.
 */
async function briefFor(
  connection: ReturnType<typeof openDatabase>,
  id: string,
): Promise<ResearchBrief | null> {
  const topic = await getTopicCluster(connection, id);
  if (!topic) return null;
  const { claims, dataStand } = await listClaims(connection, { topicKey: topic.key });
  return buildResearchBrief({ topic, claims, dataStand });
}

/** For the admin page: the brief, `null` when the topic does not exist, or unavailable. */
export async function loadResearchBrief(
  rawId: string,
): Promise<ResearchBrief | null | { error: 'unavailable' }> {
  let id: string;
  try {
    id = parseApiUuid(rawId);
  } catch {
    return null;
  }
  try {
    const connection = openDatabase();
    try {
      return await briefFor(connection, id);
    } finally {
      await connection.pool.end();
    }
  } catch {
    return { error: 'unavailable' };
  }
}

export async function readResearchBriefRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const query = request.nextUrl.searchParams;
  const format = query.get('format');
  if (
    [...query.keys()].some((k) => k !== 'format') ||
    query.getAll('format').length > 1 ||
    (format !== null && format !== 'json' && format !== 'markdown')
  ) {
    return problem(400, 'invalid_input', 'Allowed: format=json|markdown', 'query');
  }
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  }
  return databaseAction(async (connection) => {
    const brief = await briefFor(connection, id);
    if (!brief) return problem(404, 'not_found', 'Resource not found');
    if (format === 'markdown') {
      return new NextResponse(researchBriefMarkdown(brief), {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'private, no-store',
          Vary: 'Cookie',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return result(brief);
  });
}

export function rejectResearchBriefMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
