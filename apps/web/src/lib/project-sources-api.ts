import type { NextRequest } from 'next/server';
import { getProjectSources, parseApiUuid, ProjectNotFound } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 132 (DEC-163): step 2 for one production. GET returns the live shared register,
 * the register frozen with the latest topic snapshot and the differences since. Read only:
 * the register itself is changed in the shared source register (076), for every video.
 */
export async function getProjectSourcesRoute(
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
      return result(await getProjectSources(connection, id));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
  });
}

export function rejectProjectSourcesMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
