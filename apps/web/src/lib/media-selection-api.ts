import type { NextRequest } from 'next/server';
import { parseSceneSelection } from '@bluedotatlas/core/media-selection';
import {
  CoverageSceneUnknown,
  getMediaSelection,
  parseApiUuid,
  ProjectMediaLocked,
  ProjectNotFound,
  recordSceneSelection,
  runAutoPreselection,
  SceneSearchNotReady,
  SelectionAssetInvalid,
  SelectionConflict,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 110 (DEC-160): media selection per scene (MediaSelectionVersion). GET returns the
 * latest (or `?version=n`) selection with ranked options; POST `{}` runs the automatic
 * preselection (confirmed and hand-made scenes stay); POST …/scene saves the editor's change of
 * one scene against `expectedVersion`. Admin only.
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
  if (error instanceof SelectionConflict)
    return problem(409, 'selection_conflict', error.message, 'expectedVersion');
  if (error instanceof SelectionAssetInvalid)
    return problem(409, 'selection_invalid', error.message, 'assigned');
  if (error instanceof ProjectMediaLocked)
    return problem(
      409,
      'media_locked',
      'Project media cannot be changed while the project is in review, approved or archived',
    );
  return null;
}

async function guarded<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    const p = known(error);
    if (p) return p;
    throw error;
  }
}

export async function getMediaSelectionRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const query = request.nextUrl.searchParams;
  if ([...query.keys()].some((k) => k !== 'version') || query.getAll('version').length > 1)
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  const raw = query.get('version');
  if (raw !== null && !/^[1-9]\d{0,5}$/.test(raw))
    return problem(400, 'invalid_input', 'Invalid version', 'version');
  return databaseAction((connection) =>
    guarded(async () => {
      const selection = await getMediaSelection(connection, id, raw === null ? null : Number(raw));
      if (raw !== null && selection.run?.version !== Number(raw))
        return problem(404, 'not_found', 'Selection version not found');
      return result(selection);
    }),
  );
}

export async function preselectRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json;
  if (!json || typeof json !== 'object' || Array.isArray(json) || Object.keys(json).length)
    return problem(400, 'invalid_input', 'Expected an empty object', 'body');
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const run = await runAutoPreselection(connection, id);
      return result({ created: run.created, ...run.selection }, run.created ? 201 : 200);
    }),
  );
}

export async function sceneSelectionRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const parsed = parseSceneSelection(body.json);
  if (!parsed.ok) return problem(400, 'invalid_input', parsed.message, parsed.field);
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => result(await recordSceneSelection(connection, id, parsed.value), 201)),
  );
}

export function rejectMediaSelectionMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectSceneSelectionMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
