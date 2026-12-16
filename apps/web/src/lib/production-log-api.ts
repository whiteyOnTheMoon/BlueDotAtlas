import { NextResponse, type NextRequest } from 'next/server';
import { productionLog, productionLogMarkdown } from '@bluedotatlas/core/production-log';
import { parseApiUuid, productionLogFacts } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 139 (DEC-170): GET the traceable production run of a project (phases, timeline,
 * failures, paid cost, time from Create to the first MP4). `?format=md` returns Markdown.
 */
export async function getProductionLogRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const query = request.nextUrl.searchParams;
  const format = query.get('format');
  if ([...query.keys()].some((k) => k !== 'format') || (query.size && format !== 'md'))
    return problem(400, 'invalid_input', 'Only format=md is accepted', 'query');
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  }
  return databaseAction(async (connection) => {
    const project = await connection.pool.query<{ title: string }>(
      'SELECT title FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
      [id],
    );
    if (!project.rows[0]) return problem(404, 'not_found', 'Resource not found');
    const log = productionLog(await productionLogFacts(connection, id));
    if (format === 'md')
      return new NextResponse(productionLogMarkdown(project.rows[0].title, log), {
        headers: {
          'content-type': 'text/markdown; charset=utf-8',
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    return result({ projectId: id, ...log });
  });
}

export function rejectProductionLogMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
