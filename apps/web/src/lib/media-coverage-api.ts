import type { NextRequest } from 'next/server';
import { parseCoverageFallback } from '@bluedotatlas/core/media-coverage';
import {
  CoverageSceneUnknown,
  getMediaCoverage,
  parseApiUuid,
  ProjectMediaLocked,
  ProjectNotFound,
  recordCoverageFallback,
  SceneSearchNotReady,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 109 (DEC-159): the MediaCoverage report. GET returns coverage per scene of the
 * approved script (or why there is none yet); POST `{ segmentId, kind, reason }` documents a
 * deliberate fallback for a scene with too little footage (or withdraws it). Admin only.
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
  if (error instanceof SceneSearchNotReady)
    return problem(409, 'script_not_approved', error.message);
  if (error instanceof CoverageSceneUnknown)
    return problem(409, 'scene_not_searchable', error.message, 'segmentId');
  if (error instanceof ProjectMediaLocked)
    return problem(
      409,
      'media_locked',
      'Project media cannot be changed while the project is in review, approved or archived',
    );
  return null;
}

export async function getMediaCoverageRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  if ([...request.nextUrl.searchParams.keys()].length)
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  return databaseAction(async (connection) => {
    try {
      return result(await getMediaCoverage(connection, id));
    } catch (error) {
      const p = known(error);
      if (p) return p;
      throw error;
    }
  });
}

export async function recordFallbackRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const parsed = parseCoverageFallback(body.json);
  if (!parsed.ok) return problem(400, 'invalid_input', parsed.message, parsed.field);
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      return result(await recordCoverageFallback(connection, id, parsed.value), 201);
    } catch (error) {
      const p = known(error);
      if (p) return p;
      throw error;
    }
  });
}

export function rejectMediaCoverageMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
