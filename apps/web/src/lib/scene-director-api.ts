import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import type { DirectorInput } from '@bluedotatlas/core/scene-director';
import { canonicalJson } from '@bluedotatlas/core/topic-snapshot';
import {
  approvedNarration,
  buildScenePlan,
  getSavedScenePlans,
  parseApiUuid,
  ProjectMediaLocked,
  ProjectNotFound,
  recordScenePlan,
  SceneSearchNotReady,
  ScenePlanStale,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import type { Connection } from './media-workflow-api';
import { takeTiming } from './narration-api';
import { jsonBody } from './sources-api';

/**
 * Roadmap 135 (DEC-166): SceneDirectorJob. GET shows the scene plan as it would be built now
 * (approved script, approved narration timing, media selection, rights, fallbacks) next to the
 * last saved version. POST `{}` stores the current plan as the next append-only version.
 * Timing is used only while it still matches the approved timing hash (129).
 */
const hashOf = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex');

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
  if (error instanceof ScenePlanStale) return problem(409, 'scene_plan_stale', error.message);
  if (error instanceof ProjectMediaLocked)
    return problem(
      409,
      'media_locked',
      'The scene plan cannot be changed while the project is in review, approved or archived',
    );
  return null;
}

export async function narrationInput(connection: Connection, id: string) {
  const found = await approvedNarration(connection, id);
  if (!found.narration) return { narration: null, reasons: found.reasons };
  const { approval, take } = found.narration;
  const { timing } = await takeTiming(connection, id, take.id, take.scriptVersion);
  if (hashOf(timing) !== approval.timingHash)
    return {
      narration: null,
      reasons: ['The timing differs from the approved timing; approve the narration again'],
    };
  const narration: DirectorInput['narration'] = {
    takeId: take.id,
    timingHash: approval.timingHash,
    durationSeconds: timing.durationSeconds,
    segments: timing.segments.map((s) => ({ segmentId: s.segmentId, start: s.start, end: s.end })),
  };
  return { narration, reasons: [] as string[] };
}

export async function currentScenePlan(connection: Connection, id: string) {
  const { narration, reasons } = await narrationInput(connection, id);
  const plan = await buildScenePlan(connection, id, narration);
  const saved = await getSavedScenePlans(connection, id);
  return {
    plan,
    planHash: hashOf(plan),
    narrationReasons: reasons,
    saved,
    upToDate: saved.latest?.planHash === hashOf(plan),
  };
}

export async function getScenePlanRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      return result(await currentScenePlan(connection, id));
    } catch (error) {
      const response = known(error);
      if (response) return response;
      throw error;
    }
  });
}

export async function saveScenePlanRoute(request: NextRequest, params: Promise<{ id: string }>) {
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
      const { narration, reasons } = await narrationInput(connection, id);
      const plan = await buildScenePlan(connection, id, narration);
      const saved = await recordScenePlan(connection, id, plan);
      return result(
        {
          created: saved.created,
          plan,
          planHash: saved.planHash,
          narrationReasons: reasons,
          saved: { locked: saved.locked, latest: saved.latest, versions: saved.versions },
          upToDate: true,
        },
        saved.created ? 201 : 200,
      );
    } catch (error) {
      const response = known(error);
      if (response) return response;
      throw error;
    }
  });
}

export function rejectScenePlanMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
