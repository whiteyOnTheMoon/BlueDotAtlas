import type { NextRequest } from 'next/server';
import { parseBriefChange, ProjectBriefInvalid } from '@bluedotatlas/core/project-brief';
import {
  BriefConflict,
  BriefLocked,
  getProjectBrief,
  parseApiUuid,
  ProjectNotFound,
  saveProjectBrief,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 131 (DEC-162): step 1 "New Video". GET returns the project basics (title, language,
 * target length, note, revision); POST saves the whole set as the next revision against
 * `expectedRevision`. Admin only; locked from review on.
 */
async function projectParam(params: Promise<{ id: string }>) {
  try {
    return parseApiUuid((await params).id);
  } catch {
    return null;
  }
}

function known(error: unknown) {
  if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
  if (error instanceof BriefConflict)
    return result(
      {
        error: {
          code: 'brief_conflict',
          message: error.message,
          details: { field: 'expectedRevision', currentRevision: error.currentRevision },
        },
      },
      409,
    );
  if (error instanceof BriefLocked) return problem(409, 'project_locked', error.message);
  return null;
}

export async function getBriefRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if ([...request.nextUrl.searchParams.keys()].length)
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      return result(await getProjectBrief(connection, id));
    } catch (error) {
      const p = known(error);
      if (p) return p;
      throw error;
    }
  });
}

export async function saveBriefRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let input;
  try {
    input = parseBriefChange(body.json);
  } catch (error) {
    if (error instanceof ProjectBriefInvalid)
      return problem(400, 'invalid_input', 'Invalid project basics', error.field);
    throw error;
  }
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      const saved = await saveProjectBrief(connection, id, input);
      return result({ saved: saved.saved, ...saved.brief }, saved.saved ? 201 : 200);
    } catch (error) {
      const p = known(error);
      if (p) return p;
      throw error;
    }
  });
}

export function rejectBriefMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
