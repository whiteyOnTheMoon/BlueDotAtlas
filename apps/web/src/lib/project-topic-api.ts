import type { NextRequest } from 'next/server';
import {
  getProjectTopic,
  parseApiUuid,
  ProjectNotFound,
  ProjectTopicLocked,
  selectProjectTopic,
  TopicNotFound,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 094: the topic of a project (studio step 3). GET reads it with the current topic
 * data; PUT `{ "topicKey": "c-…" | null }` assigns or clears it (same origin, audited, not
 * possible while the project is in review, approved or archived).
 */
async function projectId(params: Promise<{ id: string }>) {
  try {
    return parseApiUuid((await params).id);
  } catch {
    return null;
  }
}

export async function readProjectTopicRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = await projectId(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      return result(await getProjectTopic(connection, id));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
  });
}

export async function putProjectTopicRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const id = await projectId(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const json = body.json as Record<string, unknown> | null;
  const keys = json && typeof json === 'object' && !Array.isArray(json) ? Object.keys(json) : null;
  const topicKey = json?.topicKey;
  if (
    !keys ||
    keys.length !== 1 ||
    keys[0] !== 'topicKey' ||
    !(topicKey === null || (typeof topicKey === 'string' && /^c-[0-9a-f-]{36}$/.test(topicKey)))
  ) {
    return problem(400, 'invalid_input', 'Expected { "topicKey": "c-<uuid>" | null }', 'topicKey');
  }
  return databaseAction(async (connection) => {
    try {
      return result(await selectProjectTopic(connection, id, topicKey as string | null));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      if (error instanceof TopicNotFound)
        return problem(404, 'topic_not_found', 'Topic not found', 'topicKey');
      if (error instanceof ProjectTopicLocked)
        return problem(
          409,
          'topic_locked',
          'The topic cannot be changed while the project is in review, approved or archived',
        );
      throw error;
    }
  });
}

export function rejectProjectTopicMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, PUT');
}
