import type { NextRequest, NextResponse } from 'next/server';
import {
  mediaKinds,
  MediaValidationError,
  parseAssetLicenseInput,
  parseMediaAssetInput,
  parseMediaAssetPatch,
  PROVIDER_PATTERN,
  usageContexts,
  type MediaKind,
  type UsageContext,
} from '@bluedotatlas/core/media-assets';
import {
  createMediaAsset,
  getAssetLicenses,
  getMediaAsset,
  listMediaAssets,
  MediaAssetDuplicate,
  MediaAssetNoFileHash,
  MediaAssetNotFound,
  parseApiUuid,
  recordAssetLicense,
  updateMediaAsset,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 097: media assets and their rights chain (admin only; mutations same-origin JSON).
 * Licenses are append-only: POST adds a revision, nothing updates or deletes one.
 */
function refusal(error: unknown) {
  if (error instanceof MediaValidationError) {
    return problem(400, 'invalid_input', 'Invalid media asset or license', error.fields.join(','));
  }
  if (error instanceof MediaAssetNotFound) return problem(404, 'not_found', 'Resource not found');
  if (error instanceof MediaAssetDuplicate) {
    return problem(
      409,
      'duplicate',
      'This provider asset is already registered',
      'providerAssetId',
    );
  }
  if (error instanceof MediaAssetNoFileHash) {
    return problem(
      409,
      'no_file_hash',
      'A clearance needs the file version: record the SHA-256 first',
      'fileSha256',
    );
  }
  return null;
}

async function guarded(work: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await work();
  } catch (error) {
    const answer = refusal(error);
    if (answer) return answer;
    throw error;
  }
}

function uuidOf(value: string) {
  try {
    return parseApiUuid(value);
  } catch {
    return null;
  }
}

const QUERY_KEYS = new Set(['kind', 'provider', 'usableFor']);

export async function listMediaAssetsRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const params = request.nextUrl.searchParams;
  const keys = [...params.keys()];
  const bad = keys.find((k) => !QUERY_KEYS.has(k) || params.getAll(k).length > 1);
  if (bad) return problem(400, 'invalid_input', 'Unsupported query parameter', 'query');
  const kind = params.get('kind');
  const provider = params.get('provider');
  const usableFor = params.get('usableFor');
  if (kind !== null && !(mediaKinds as readonly string[]).includes(kind)) {
    return problem(400, 'invalid_input', 'Unknown media kind', 'kind');
  }
  if (provider !== null && !PROVIDER_PATTERN.test(provider)) {
    return problem(400, 'invalid_input', 'Invalid provider', 'provider');
  }
  if (usableFor !== null && !(usageContexts as readonly string[]).includes(usableFor)) {
    return problem(400, 'invalid_input', 'Unknown usage context', 'usableFor');
  }
  return databaseAction(async (connection) =>
    result(
      await listMediaAssets(connection, {
        ...(kind ? { kind: kind as MediaKind } : {}),
        ...(provider ? { provider } : {}),
        ...(usableFor ? { usableFor: usableFor as UsageContext } : {}),
      }),
    ),
  );
}

export async function createMediaAssetRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let input;
  try {
    input = parseMediaAssetInput(body.json);
  } catch (error) {
    return refusal(error) ?? problem(400, 'invalid_input', 'Invalid media asset');
  }
  return databaseAction((connection) =>
    guarded(async () => result(await createMediaAsset(connection, input), 201)),
  );
}

export async function readMediaAssetRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Detail route does not accept query parameters', 'query');
  }
  const id = uuidOf((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  return databaseAction(async (connection) => {
    const asset = await getMediaAsset(connection, id);
    return asset ? result(asset) : problem(404, 'not_found', 'Resource not found');
  });
}

export async function patchMediaAssetRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = uuidOf((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let patch;
  try {
    patch = parseMediaAssetPatch(body.json);
  } catch (error) {
    return refusal(error) ?? problem(400, 'invalid_input', 'Invalid media asset');
  }
  return databaseAction((connection) =>
    guarded(async () => result(await updateMediaAsset(connection, id, patch))),
  );
}

export async function listAssetLicensesRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Route does not accept query parameters', 'query');
  }
  const id = uuidOf((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => result(await getAssetLicenses(connection, id))),
  );
}

export async function recordAssetLicenseRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = uuidOf((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let input;
  try {
    input = parseAssetLicenseInput(body.json);
  } catch (error) {
    return refusal(error) ?? problem(400, 'invalid_input', 'Invalid license');
  }
  return databaseAction((connection) =>
    guarded(async () => result(await recordAssetLicense(connection, id, input), 201)),
  );
}

export function rejectMediaAssetsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
export function rejectMediaAssetMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, PATCH');
}
export function rejectAssetLicensesMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
