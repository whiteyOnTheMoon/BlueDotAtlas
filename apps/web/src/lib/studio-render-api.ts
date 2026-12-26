import type { NextRequest } from 'next/server';
import { renderPreflight } from '@bluedotatlas/core/render-preflight';
import {
  BRAND_INTRO_FRAMES,
  BRAND_OUTRO_FRAMES,
  renderEtaMinutes,
  STUDIO_RENDER_VERSION,
} from '@bluedotatlas/core/studio-render';
import {
  cancelStudioRender,
  enqueueStudioRender,
  listStudioRenders,
  parseApiUuid,
  ProjectNotFound,
  retryableStudioRender,
  StudioRenderActive,
  studioRenderEnabled,
  StudioRenderNotFound,
  StudioRenderState,
} from '@bluedotatlas/db/api';
import { currentRenderInputs, renderMismatch } from './dependencies-api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import type { Connection } from './media-workflow-api';
import { preflightFacts } from './render-preflight-api';
import { currentScenePlan, narrationInput } from './scene-director-api';
import { jsonBody } from './sources-api';

/**
 * Roadmap 137 (DEC-168): render control in step 7. GET lists the project's studio renders with
 * status, a non-binding ETA and the log. POST `{}` starts a render only after the server-side
 * preflight (136) passes and freezes its inputs; cancel and retry act on one job. The render
 * itself runs in the worker, independent of the browser.
 */
const id = (raw: string) => {
  try {
    return parseApiUuid(raw);
  } catch {
    return null;
  }
};

function known(error: unknown) {
  if (error instanceof ProjectNotFound || error instanceof StudioRenderNotFound)
    return problem(404, 'not_found', 'Resource not found');
  if (error instanceof StudioRenderActive) return problem(409, 'render_active', error.message);
  if (error instanceof StudioRenderState) return problem(409, 'render_state', error.message);
  return null;
}

const disabled = () =>
  problem(
    403,
    'render_not_enabled',
    'Rendering is not enabled on this server; the render worker must be set up first',
  );

async function emptyBody(request: NextRequest) {
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json;
  if (!json || typeof json !== 'object' || Array.isArray(json) || Object.keys(json).length)
    return problem(400, 'invalid_input', 'Expected an empty object', 'body');
  return null;
}

/** Runs the preflight on the server and freezes the inputs of a new render. */
async function startRender(connection: Connection, projectId: string, retryOf: string | null) {
  const preflight = renderPreflight(await preflightFacts(connection, projectId));
  if (!preflight.ready)
    return result(
      {
        error: {
          code: 'preflight_failed',
          message:
            'The render preflight has red items: ' +
            preflight.items
              .filter((i) => i.required && i.status === 'fail')
              .map((i) => i.label)
              .join(', '),
          details: { items: preflight.items.filter((i) => i.status === 'fail') },
        },
      },
      409,
    );
  const plan = await currentScenePlan(connection, projectId);
  const { narration } = await narrationInput(connection, projectId);
  const saved = plan.saved.latest;
  if (!saved || !plan.upToDate || !narration)
    return problem(409, 'preflight_failed', 'The saved scene plan or narration changed; reload');
  const job = await enqueueStudioRender(connection, projectId, {
    version: STUDIO_RENDER_VERSION,
    projectId,
    scenePlanVersion: saved.version,
    planHash: saved.planHash,
    scriptVersion: saved.scriptVersion,
    takeId: narration.takeId,
    timingHash: narration.timingHash,
    // DEC-190: narration plus brand intro and outro.
    filmSeconds: narration.durationSeconds + (BRAND_INTRO_FRAMES + BRAND_OUTRO_FRAMES) / 30,
    retryOf,
  });
  return result({ ...job, ...(await renderList(connection, projectId)) }, 202);
}

async function renderList(connection: Connection, projectId: string) {
  const now = Date.now();
  // 138: a finished render counts as final only while its inputs are the current ones.
  const inputs = await currentRenderInputs(connection, projectId);
  const items = (await listStudioRenders(connection, projectId)).map((j) => ({
    ...j,
    outdated: j.status === 'succeeded' ? renderMismatch(j.manifest, inputs) : [],
    etaMinutes: renderEtaMinutes({
      status: j.status,
      filmSeconds: j.manifest.filmSeconds,
      progressPct: j.progressPct,
      elapsedMs: j.startedAt ? now - new Date(j.startedAt).getTime() : null,
    }),
    mediaUrl: j.video.ready ? `/api/v1/videos/${j.video.id}/file` : null,
    downloadUrl: j.video.ready ? `/api/v1/videos/${j.video.id}/file?download=1` : null,
  }));
  return { enabled: studioRenderEnabled(), items };
}

export async function getRendersRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const projectId = id((await params).id);
  if (!projectId) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    const exists = await connection.pool.query(
      'SELECT 1 FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
      [projectId],
    );
    if (!exists.rowCount) return problem(404, 'not_found', 'Resource not found');
    return result(await renderList(connection, projectId));
  });
}

export async function startRenderRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const bad = await emptyBody(request);
  if (bad) return bad;
  const projectId = id((await params).id);
  if (!projectId) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  if (!studioRenderEnabled()) return disabled();
  return databaseAction(async (connection) => {
    try {
      return await startRender(connection, projectId, null);
    } catch (error) {
      const response = known(error);
      if (response) return response;
      throw error;
    }
  });
}

export async function renderActionRoute(
  request: NextRequest,
  params: Promise<{ id: string; jobId: string }>,
  action: 'cancel' | 'retry',
) {
  const denied = await adminGate();
  if (denied) return denied;
  const bad = await emptyBody(request);
  if (bad) return bad;
  const p = await params;
  const projectId = id(p.id);
  const jobId = id(p.jobId);
  if (!projectId || !jobId) return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  if (!studioRenderEnabled()) return disabled();
  return databaseAction(async (connection) => {
    try {
      if (action === 'cancel') {
        const r = await cancelStudioRender(connection, projectId, jobId);
        return result({ ...r, ...(await renderList(connection, projectId)) });
      }
      await retryableStudioRender(connection, projectId, jobId);
      return await startRender(connection, projectId, jobId);
    } catch (error) {
      const response = known(error);
      if (response) return response;
      throw error;
    }
  });
}

export function rejectRendersMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectRenderActionMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
