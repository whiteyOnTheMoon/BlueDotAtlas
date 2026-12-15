import type { NextRequest } from 'next/server';
import { getResearchHandoff, parseApiUuid, ProjectNotFound } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 133 (DEC-164): the research handoff of step 3. GET returns exactly what the outline
 * and the script may use from the latest topic snapshot, the excluded claims with their reason,
 * the frozen source register, the project brief and whether outline and script are built on
 * that snapshot. Read only.
 */
export async function getResearchHandoffRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if ([...request.nextUrl.searchParams.keys()].length)
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  }
  return databaseAction(async (connection) => {
    try {
      return result(await getResearchHandoff(connection, id));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
  });
}

export function rejectResearchHandoffMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
