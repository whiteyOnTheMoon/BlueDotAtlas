import type { NextRequest, NextResponse } from 'next/server';
import { outlineFromModel, outlinePromptInput, OUTLINE_PROMPT } from '@bluedotatlas/core/outline';
import {
  draftOutline,
  getOutline,
  latestSnapshotForOutline,
  listOutlineVersions,
  llmGenerationStore,
  OutlineGenerationMissing,
  OutlineInvalid,
  OutlineNoSnapshot,
  OutlineSnapshotMismatch,
  OutlineVersionConflict,
  parseApiUuid,
  ProjectNotFound,
  saveOutline,
} from '@bluedotatlas/db/api';
import {
  definePrompt,
  llmAdapterFromEnv,
  LlmError,
  monthlyCapFromEnv,
  runGeneration,
} from '@bluedotatlas/providers/llm';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 114: outline of a project. GET latest with check and versions; POST saves a manual
 * edit; POST …/draft builds a deterministic draft from the frozen brief (no cost); POST
 * …/generate asks the configured LLM (113) and stores the generation and the outline.
 */
const outlinePrompt = definePrompt(OUTLINE_PROMPT);

async function projectId(params: Promise<{ id: string; version?: string }>) {
  const raw = await params;
  try {
    const id = parseApiUuid(raw.id);
    if (raw.version === undefined) return { id, version: null };
    if (!/^[1-9]\d{0,5}$/.test(raw.version)) return null;
    return { id, version: Number(raw.version) };
  } catch {
    return null;
  }
}

function failure(error: unknown) {
  if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
  if (error instanceof OutlineNoSnapshot) return problem(409, 'no_snapshot', error.message);
  if (error instanceof OutlineInvalid)
    return problem(400, 'invalid_outline', error.errors.slice(0, 5).join('; '), 'outline');
  if (error instanceof OutlineSnapshotMismatch)
    return problem(409, 'snapshot_mismatch', error.message, 'outline.basedOn');
  if (error instanceof OutlineGenerationMissing)
    return problem(409, 'generation_missing', error.message, 'generationId');
  if (error instanceof OutlineVersionConflict)
    return problem(
      409,
      'version_conflict',
      `A newer outline version exists (latest: ${error.latestVersion ?? 'none'}); reload before saving`,
      'parentVersion',
    );
  if (error instanceof LlmError) {
    const status = ['disabled', 'not_configured'].includes(error.code)
      ? 409
      : ['approval_required', 'budget_exceeded'].includes(error.code)
        ? 402
        : 502;
    return problem(status, 'llm_' + error.code, error.message);
  }
  return null;
}

const guarded = async (run: () => Promise<NextResponse>): Promise<NextResponse> => {
  try {
    return await run();
  } catch (error) {
    const known = failure(error);
    if (known) return known;
    throw error;
  }
};

function parentOf(json: Record<string, unknown>) {
  const parent = json.parentVersion;
  return parent === null || (Number.isInteger(parent) && (parent as number) > 0)
    ? { ok: true as const, value: parent as number | null }
    : { ok: false as const };
}

async function objectBody(request: NextRequest, allowed: string[]) {
  const body = await jsonBody(request);
  if ('response' in body) return { response: body.response };
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return { response: problem(400, 'invalid_input', 'Expected a JSON object', 'body') };
  const extra = Object.keys(json).filter((k) => !allowed.includes(k));
  if (extra.length) return { response: problem(400, 'invalid_input', 'Unknown field', extra[0]) };
  const parent = parentOf(json);
  if (!parent.ok)
    return {
      response: problem(
        400,
        'invalid_input',
        'parentVersion must be null or a version',
        'parentVersion',
      ),
    };
  return { json, parentVersion: parent.value };
}

export async function readOutlineRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const ids = await projectId(params);
  if (!ids) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () =>
      result({
        latest: await getOutline(connection, ids.id),
        versions: await listOutlineVersions(connection, ids.id),
      }),
    ),
  );
}

export async function readOutlineVersionRoute(
  request: NextRequest,
  params: Promise<{ id: string; version: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const ids = await projectId(params);
  if (!ids || ids.version === null)
    return problem(400, 'invalid_input', 'Invalid project or version', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const o = await getOutline(connection, ids.id, ids.version!);
      return o ? result(o) : problem(404, 'not_found', 'Resource not found');
    }),
  );
}

export async function saveOutlineRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await objectBody(request, ['outline', 'parentVersion']);
  if (body.response) return body.response;
  const ids = await projectId(params);
  if (!ids) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const saved = await saveOutline(connection, ids.id, {
        outline: body.json.outline,
        parentVersion: body.parentVersion,
        origin: 'edited',
      });
      return result(saved, saved.created ? 201 : 200);
    }),
  );
}

export async function draftOutlineRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await objectBody(request, ['parentVersion']);
  if (body.response) return body.response;
  const ids = await projectId(params);
  if (!ids) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const saved = await draftOutline(connection, ids.id, body.parentVersion);
      return result(saved, saved.created ? 201 : 200);
    }),
  );
}

export async function generateOutlineRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await objectBody(request, ['parentVersion', 'approvedMaxEur']);
  if (body.response) return body.response;
  const approved = body.json.approvedMaxEur;
  if (
    approved !== undefined &&
    !(typeof approved === 'number' && Number.isFinite(approved) && approved > 0 && approved <= 25)
  )
    return problem(400, 'invalid_input', 'approvedMaxEur must be 0–25', 'approvedMaxEur');
  const ids = await projectId(params);
  if (!ids) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const snapshot = await latestSnapshotForOutline(connection, ids.id);
      const adapter = llmAdapterFromEnv(process.env);
      const { id: generationId, record } = await runGeneration({
        adapter,
        prompt: outlinePrompt,
        input: outlinePromptInput(snapshot.brief),
        store: llmGenerationStore(connection),
        purpose: 'outline',
        projectId: ids.id,
        monthlyCapEur: monthlyCapFromEnv(process.env),
        ...(typeof approved === 'number' ? { approvedMaxEur: approved } : {}),
      });
      const parsed = outlineFromModel(record.output ?? '', {
        projectId: ids.id,
        basedOn: { snapshotVersion: snapshot.snapshotVersion, snapshotHash: snapshot.snapshotHash },
        fallbackTitle: snapshot.projectTitle,
      });
      if (!parsed.ok)
        return problem(
          422,
          'model_output_invalid',
          `The model answer is not a valid outline (generation ${generationId}): ${parsed.errors.slice(0, 3).join('; ')}`,
        );
      const saved = await saveOutline(connection, ids.id, {
        outline: parsed.outline,
        parentVersion: body.parentVersion,
        origin: 'generated',
        generationId,
      });
      return result({ ...saved, generationId }, 201);
    }),
  );
}

export function rejectOutlineMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectOutlineActionMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}

export function rejectOutlineVersionMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
