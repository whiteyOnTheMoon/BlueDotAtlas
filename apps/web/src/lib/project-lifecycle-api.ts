import type { NextRequest } from 'next/server';
import { InvalidStatusTransition } from '@bluedotatlas/core';
import { LifecycleInputInvalid, parseLifecycleMove } from '@bluedotatlas/core/project-lifecycle';
import {
  getProjectLifecycle,
  LifecycleConflict,
  LifecycleTransitionRefused,
  moveProjectLifecycle,
  parseApiUuid,
  ProjectNotFound,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 130 (DEC-161): the binding project lifecycle. GET returns stage, facts, health, every
 * possible move with its blockers and the history; POST `{ to, expectedStage, reason? }` moves
 * the project only along a listed edge whose requirements hold right now. Admin only.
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
  if (error instanceof LifecycleConflict)
    return result(
      {
        error: {
          code: 'lifecycle_conflict',
          message: error.message,
          details: { field: 'expectedStage', currentStage: error.currentStage },
        },
      },
      409,
    );
  if (error instanceof LifecycleTransitionRefused)
    return result(
      {
        error: {
          code: 'transition_refused',
          message: error.message,
          details: { field: 'to', blockers: error.blockers },
        },
      },
      409,
    );
  if (error instanceof InvalidStatusTransition)
    return problem(409, 'transition_refused', 'The project status does not allow this move', 'to');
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

export async function getLifecycleRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if ([...request.nextUrl.searchParams.keys()].length)
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => result(await getProjectLifecycle(connection, id))),
  );
}

export async function moveLifecycleRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let move;
  try {
    move = parseLifecycleMove(body.json);
  } catch (error) {
    if (error instanceof LifecycleInputInvalid)
      return problem(400, 'invalid_input', 'Invalid lifecycle move', error.field);
    throw error;
  }
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => result(await moveProjectLifecycle(connection, id, move), 201)),
  );
}

export function rejectLifecycleMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
