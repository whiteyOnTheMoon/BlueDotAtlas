import type { NextRequest } from 'next/server';
import {
  rankSceneCandidates,
  scenePlan,
  SCENE_SEARCH_PER_QUERY,
} from '@bluedotatlas/core/scene-media-search';
import {
  getSceneMediaSearch,
  parseApiUuid,
  ProjectMediaLocked,
  ProjectNotFound,
  recordSceneMediaSearch,
  sceneSearchSource,
  SceneSearchNotReady,
} from '@bluedotatlas/db/api';
import { runPlannedQueries } from '@bluedotatlas/providers/media';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import type { Connection } from './media-workflow-api';
import { mediaRegistry } from './media-search-api';
import { jsonBody } from './sources-api';

/**
 * Roadmap 108 (DEC-158): the scene-specific media search (SceneMediaSearchJob). GET returns
 * the latest (or `?version=n`) search with coverage and proposals per scene; POST `{}` checks
 * coverage of the approved script, searches for the scenes with gaps and stores the next
 * version. Nothing is imported or assigned. Admin only.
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
  if (error instanceof ProjectMediaLocked)
    return problem(
      409,
      'media_locked',
      'Project media cannot be changed while the project is in review, approved or archived',
    );
  return null;
}

export async function getSceneMediaRoute(request: NextRequest, params: Promise<{ id: string }>) {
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
  return databaseAction(async (connection) => {
    try {
      const search = await getSceneMediaSearch(connection, id, raw === null ? null : Number(raw));
      if (raw !== null && search.run?.version !== Number(raw))
        return problem(404, 'not_found', 'Search version not found');
      return result(search);
    } catch (error) {
      const p = known(error);
      if (p) return p;
      throw error;
    }
  });
}

/** The SceneMediaSearchJob itself; also run by the media workflow (134). */
export async function runSceneSearchJob(connection: Connection, id: string) {
  const source = await sceneSearchSource(connection, id);
  if (source.locked) throw new ProjectMediaLocked();
  const plan = scenePlan(source);
  const { outcomes, hits } = plan.queries.length
    ? await runPlannedQueries(mediaRegistry(), plan.queries, SCENE_SEARCH_PER_QUERY)
    : { outcomes: [], hits: [] };
  const approved = new Set(source.assets.map((a) => a.provider + '\u0000' + a.providerAssetId));
  const proposals = rankSceneCandidates(plan, hits, source.topic, approved);
  return recordSceneMediaSearch(connection, id, { plan, outcomes, proposals });
}

export async function runSceneMediaRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json;
  if (!json || typeof json !== 'object' || Array.isArray(json) || Object.keys(json).length)
    return problem(400, 'invalid_input', 'Expected an empty object', 'body');
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      return result(await runSceneSearchJob(connection, id), 201);
    } catch (error) {
      const p = known(error);
      if (p) return p;
      throw error;
    }
  });
}

export function rejectSceneMediaMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
