import type { NextRequest, NextResponse } from 'next/server';
import {
  getScriptVersion,
  listScriptVersions,
  parseApiUuid,
  ProjectNotFound,
  saveScriptVersion,
  ScriptGenerationMissing,
  ScriptInvalid,
  ScriptSnapshotMismatch,
  ScriptVersionConflict,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 112: script versions (`script.v1`) of a project. GET returns the latest version
 * with the version list; GET …/versions/<n> reads one version; POST saves the next version
 * and needs the version the edit was based on (`parentVersion`, null for the first).
 */
const ORIGINS = ['manual', 'generated', 'edited', 'regenerated'] as const;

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
  if (error instanceof ScriptInvalid)
    return problem(400, 'invalid_script', error.errors.slice(0, 5).join('; '), 'document');
  if (error instanceof ScriptGenerationMissing)
    return problem(409, 'generation_missing', error.message, 'generationId');
  if (error instanceof ScriptSnapshotMismatch)
    return problem(409, 'snapshot_mismatch', error.message, 'document.basedOn');
  if (error instanceof ScriptVersionConflict)
    return problem(
      409,
      'version_conflict',
      `A newer script version exists (latest: ${error.latestVersion ?? 'none'}); reload before saving`,
      'parentVersion',
    );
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

export async function readScriptRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () =>
      result({
        latest: await getScriptVersion(connection, parsed.id),
        versions: await listScriptVersions(connection, parsed.id),
      }),
    ),
  );
}

export async function readScriptVersionRoute(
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
  return databaseAction((connection) =>
    guarded(async () => {
      const version = await getScriptVersion(connection, parsed.id, parsed.version!);
      return version ? result(version) : problem(404, 'not_found', 'Resource not found');
    }),
  );
}

export async function saveScriptRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['document', 'parentVersion', 'origin', 'note', 'generationId'].includes(k),
  );
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  const parent = json.parentVersion;
  if (!(parent === null || (Number.isInteger(parent) && (parent as number) > 0)))
    return problem(
      400,
      'invalid_input',
      'parentVersion must be null or a version',
      'parentVersion',
    );
  const origin = json.origin ?? 'manual';
  if (!ORIGINS.includes(origin as (typeof ORIGINS)[number]))
    return problem(400, 'invalid_input', 'Unknown origin', 'origin');
  if (json.note !== undefined && (typeof json.note !== 'string' || json.note.length > 500))
    return problem(400, 'invalid_input', 'note must be text up to 500 characters', 'note');
  let generationId: string | null = null;
  if (json.generationId !== undefined && json.generationId !== null) {
    try {
      generationId = parseApiUuid(String(json.generationId));
    } catch {
      return problem(400, 'invalid_input', 'generationId must be an id', 'generationId');
    }
  }
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const saved = await saveScriptVersion(connection, parsed.id, {
        document: json.document,
        parentVersion: parent as number | null,
        origin: origin as (typeof ORIGINS)[number],
        ...(typeof json.note === 'string' ? { note: json.note } : {}),
        generationId,
      });
      return result(saved, saved.created ? 201 : 200);
    }),
  );
}

export function rejectScriptMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectScriptVersionMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
