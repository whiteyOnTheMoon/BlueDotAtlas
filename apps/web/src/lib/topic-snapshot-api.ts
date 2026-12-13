import type { NextRequest } from 'next/server';
import {
  acceptTopicUpdates,
  getTopicSnapshot,
  getTopicSnapshots,
  NoProjectTopic,
  parseApiUuid,
  ProjectNotFound,
  ProjectTopicLocked,
  TopicNotFound,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 095: topic snapshots of a project. GET lists the versions with the latest frozen
 * content and the changes in the live topic; GET …/<version> reads one version; POST
 * freezes the live topic as the next version ("accept updates").
 */
async function ids(params: Promise<{ id: string; version?: string }>) {
  const raw = await params;
  let id: string;
  try {
    id = parseApiUuid(raw.id);
  } catch {
    return null;
  }
  if (raw.version === undefined) return { id, version: null };
  if (!/^[1-9]\d{0,5}$/.test(raw.version)) return null;
  return { id, version: Number(raw.version) };
}

function failure(error: unknown) {
  if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
  if (error instanceof NoProjectTopic)
    return problem(409, 'no_topic', 'Select a topic for the project first');
  if (error instanceof TopicNotFound)
    return problem(409, 'topic_missing', 'The selected topic no longer exists; keep the snapshot');
  if (error instanceof ProjectTopicLocked)
    return problem(
      409,
      'topic_locked',
      'Snapshots cannot be updated while the project is in review, approved or archived',
    );
  return null;
}

export async function listTopicSnapshotsRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      return result(await getTopicSnapshots(connection, parsed.id));
    } catch (error) {
      const known = failure(error);
      if (known) return known;
      throw error;
    }
  });
}

export async function readTopicSnapshotRoute(
  request: NextRequest,
  params: Promise<{ id: string; version: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed || parsed.version === null)
    return problem(400, 'invalid_input', 'Invalid project or version', 'id');
  return databaseAction(async (connection) => {
    try {
      const snapshot = await getTopicSnapshot(connection, parsed.id, parsed.version!);
      return snapshot ? result(snapshot) : problem(404, 'not_found', 'Resource not found');
    } catch (error) {
      const known = failure(error);
      if (known) return known;
      throw error;
    }
  });
}

export async function acceptTopicUpdatesRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json;
  if (!json || typeof json !== 'object' || Array.isArray(json) || Object.keys(json).length)
    return problem(400, 'invalid_input', 'Expected an empty JSON object', 'body');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      const accepted = await acceptTopicUpdates(connection, parsed.id);
      return result(accepted, accepted.created ? 201 : 200);
    } catch (error) {
      const known = failure(error);
      if (known) return known;
      throw error;
    }
  });
}

export function rejectSnapshotsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectSnapshotMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
