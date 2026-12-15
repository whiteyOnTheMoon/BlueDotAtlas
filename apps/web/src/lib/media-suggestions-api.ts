import type { NextRequest } from 'next/server';
import { initialSearchPlan } from '@bluedotatlas/core/media-initial-search';
import {
  getMediaSearch,
  initialSearchSource,
  MediaSearchStale,
  NoProjectTopic,
  parseApiUuid,
  ProjectMediaLocked,
  ProjectNotFound,
  recordMediaSearchRun,
} from '@bluedotatlas/db/api';
import { runInitialSearch } from '@bluedotatlas/providers/media';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import type { Connection } from './media-workflow-api';
import { mediaRegistry } from './media-search-api';
import { jsonBody } from './sources-api';

/**
 * Roadmap 107 (DEC-157): the first media search of a project (InitialSearchJob). GET returns
 * the latest (or `?version=n`) search with its ranked suggestions; POST `{}` plans the search
 * from the latest topic snapshot, runs it against the enabled providers and stores it as the
 * next version. Nothing is imported: the editor adds suggestions to the library. Admin only.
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
  if (error instanceof NoProjectTopic)
    return problem(409, 'no_topic', 'Select a topic in step 3 first');
  if (error instanceof MediaSearchStale)
    return problem(409, 'search_stale', 'The topic snapshot changed during the search; try again');
  if (error instanceof ProjectMediaLocked)
    return problem(
      409,
      'media_locked',
      'Project media cannot be changed while the project is in review, approved or archived',
    );
  return null;
}

export async function getMediaSuggestionsRoute(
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
  return databaseAction(async (connection) => {
    try {
      const search = await getMediaSearch(connection, id, raw === null ? null : Number(raw));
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

export class NoSearchQueries extends Error {
  constructor() {
    super('The topic gives no search terms');
    this.name = 'NoSearchQueries';
  }
}

/** The InitialSearchJob itself; also run by the media workflow (134). */
export async function runInitialSearchJob(connection: Connection, id: string) {
  const source = await initialSearchSource(connection, id);
  if (source.locked) throw new ProjectMediaLocked();
  const plan = initialSearchPlan(source);
  if (!plan.queries.length) throw new NoSearchQueries();
  const { outcomes, suggestions } = await runInitialSearch(mediaRegistry(), plan);
  return recordMediaSearchRun(connection, id, { plan, outcomes, suggestions });
}

export async function runMediaSuggestionsRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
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
      return result(await runInitialSearchJob(connection, id), 201);
    } catch (error) {
      if (error instanceof NoSearchQueries)
        return problem(409, 'no_queries', 'The topic gives no search terms', 'topic');
      const p = known(error);
      if (p) return p;
      throw error;
    }
  });
}

export function rejectMediaSuggestionsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
