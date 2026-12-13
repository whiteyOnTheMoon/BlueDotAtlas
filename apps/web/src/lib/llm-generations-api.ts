import type { NextRequest } from 'next/server';
import { getLlmGeneration, listLlmGenerations, parseApiUuid } from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 113: read-only trace of LLM generations — prompt id/version/hash, model and
 * reported version, input hash, usage, cost and status; GET …/<id> adds input and output.
 */
export async function listLlmGenerationsRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const params = request.nextUrl.searchParams;
  const unknown = [...params.keys()].filter((k) => !['projectId', 'limit'].includes(k));
  if (unknown.length) return problem(400, 'invalid_input', 'Unknown query parameter', unknown[0]);
  if (params.getAll('projectId').length > 1 || params.getAll('limit').length > 1)
    return problem(400, 'invalid_input', 'Repeated query parameter', 'query');
  let projectId: string | undefined;
  const rawProject = params.get('projectId');
  if (rawProject !== null) {
    try {
      projectId = parseApiUuid(rawProject);
    } catch {
      return problem(400, 'invalid_input', 'Invalid project identifier', 'projectId');
    }
  }
  const rawLimit = params.get('limit');
  if (rawLimit !== null && !/^(?:[1-9]\d?|1\d\d|200)$/.test(rawLimit))
    return problem(400, 'invalid_input', 'limit must be 1–200', 'limit');
  return databaseAction(async (connection) =>
    result(
      await listLlmGenerations(connection, {
        ...(projectId ? { projectId } : {}),
        ...(rawLimit ? { limit: Number(rawLimit) } : {}),
      }),
    ),
  );
}

export async function readLlmGenerationRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  }
  return databaseAction(async (connection) => {
    const generation = await getLlmGeneration(connection, id);
    return generation ? result(generation) : problem(404, 'not_found', 'Resource not found');
  });
}

export function rejectLlmGenerationsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
