import type { NextRequest } from 'next/server';
import { MEDIA_JOBS, mediaWorkflow, type MediaJob } from '@bluedotatlas/core/media-workflow';
import {
  getMediaWorkflow,
  mediaWorkflowFacts,
  openDatabase,
  parseApiUuid,
  ProjectNotFound,
  recordMediaWorkflowRun,
  runAutoPreselection,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { runInitialSearchJob } from './media-suggestions-api';
import { runSceneSearchJob } from './scene-media-api';
import { jsonBody } from './sources-api';

/**
 * Roadmap 134 (DEC-165): MediaWorkflow orchestration. GET reports where the media work of a
 * project stands and which automatic jobs are due. POST `{}` runs exactly the due jobs in graph
 * order (initial search, scene search, preselection), each at most once per call and never
 * twice for the same input; every attempt is recorded. The script is never generated here.
 */
export type Connection = ReturnType<typeof openDatabase>;

async function projectParam(params: Promise<{ id: string }>) {
  try {
    return parseApiUuid((await params).id);
  } catch {
    return null;
  }
}

const RUNNERS: Record<MediaJob, (c: Connection, id: string) => Promise<'created' | 'unchanged'>> = {
  initial_search: async (c, id) => (await runInitialSearchJob(c, id), 'created'),
  scene_search: async (c, id) => (await runSceneSearchJob(c, id), 'created'),
  preselection: async (c, id) =>
    (await runAutoPreselection(c, id)).created ? 'created' : 'unchanged',
};

export async function getMediaWorkflowRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if ([...request.nextUrl.searchParams.keys()].length)
    return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  const id = await projectParam(params);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      return result(await getMediaWorkflow(connection, id));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
  });
}

export async function runMediaWorkflowRoute(request: NextRequest, params: Promise<{ id: string }>) {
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
      const first = await mediaWorkflowFacts(connection, id);
      if (first.locked)
        return problem(
          409,
          'media_locked',
          'Project media cannot be changed while the project is in review, approved or archived',
        );
      const ran: { job: MediaJob; outcome: string; detail: string | null }[] = [];
      // At most one run per job per call: the loop is bounded by the number of jobs.
      for (let i = 0; i < MEDIA_JOBS.length; i++) {
        const report = mediaWorkflow(await mediaWorkflowFacts(connection, id));
        const job = report.jobs.find((j) => !ran.some((r) => r.job === j));
        if (!job) break;
        const fingerprint = report.stages.find((s) => s.stage === job)!.fingerprint!;
        let outcome: 'created' | 'unchanged' | 'failed';
        let detail: string | null = null;
        try {
          outcome = await RUNNERS[job](connection, id);
        } catch (error) {
          outcome = 'failed';
          detail =
            error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : 'failed';
        }
        await recordMediaWorkflowRun(connection, id, { job, fingerprint, outcome, detail });
        ran.push({ job, outcome, detail });
      }
      return result({ ran, ...(await getMediaWorkflow(connection, id)) }, ran.length ? 201 : 200);
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
  });
}

export function rejectMediaWorkflowMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
