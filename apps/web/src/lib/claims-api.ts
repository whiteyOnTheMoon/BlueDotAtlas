import type { NextRequest, NextResponse } from 'next/server';
import {
  ClaimValidationError,
  parseClaimInput,
  parseClaimPatch,
  parseEvidenceInput,
} from '@bluedotatlas/core/claims';
import {
  addEvidence,
  ClaimNotFound,
  ClaimReferenceError,
  ClaimRuleError,
  createClaim,
  getClaim,
  listClaims,
  parseApiUuid,
  updateClaim,
  withdrawEvidence,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 090: claims and evidence API (admin only; mutations same-origin JSON, 8 KB).
 * Answers name the offending fields or rule codes, never echo submitted values.
 */
function refusal(error: unknown) {
  if (error instanceof ClaimValidationError) {
    return problem(400, 'invalid_input', 'Invalid claim or evidence', error.fields.join(','));
  }
  if (error instanceof ClaimReferenceError) {
    return problem(400, 'invalid_input', 'Referenced resource does not exist', error.field);
  }
  if (error instanceof ClaimNotFound) return problem(404, 'not_found', 'Resource not found');
  if (error instanceof ClaimRuleError) {
    return problem(
      409,
      'claim_rule',
      'This change would hide missing evidence: ' + error.issues.join(', '),
      error.issues.join(','),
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

export async function listClaimsRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const params = request.nextUrl.searchParams;
  const keys = [...params.keys()];
  const topicKey = params.get('topicKey');
  const projectId = params.get('projectId');
  const valid =
    keys.length === 1 &&
    ((topicKey !== null && /^c-[0-9a-f-]{36}$/.test(topicKey)) ||
      (projectId !== null && uuidOf(projectId) !== null));
  if (!valid) {
    return problem(
      400,
      'invalid_input',
      'Exactly one of topicKey or projectId is required',
      'query',
    );
  }
  return databaseAction(async (connection) =>
    result(
      await listClaims(connection, topicKey ? { topicKey } : { projectId: uuidOf(projectId!)! }),
    ),
  );
}

export async function createClaimRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let input;
  try {
    input = parseClaimInput(body.json);
  } catch (error) {
    return refusal(error) ?? problem(400, 'invalid_input', 'Invalid claim');
  }
  return databaseAction((connection) =>
    guarded(async () => result(await createClaim(connection, input), 201)),
  );
}

export async function readClaimRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size) {
    return problem(400, 'invalid_input', 'Detail route does not accept query parameters', 'query');
  }
  const id = uuidOf((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  return databaseAction(async (connection) => {
    const claim = await getClaim(connection, id);
    return claim ? result(claim) : problem(404, 'not_found', 'Resource not found');
  });
}

export async function patchClaimRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = uuidOf((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let patch;
  try {
    patch = parseClaimPatch(body.json);
  } catch (error) {
    return refusal(error) ?? problem(400, 'invalid_input', 'Invalid claim');
  }
  return databaseAction((connection) =>
    guarded(async () => result(await updateClaim(connection, id, patch))),
  );
}

export async function addEvidenceRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const id = uuidOf((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let input;
  try {
    input = parseEvidenceInput(body.json);
  } catch (error) {
    return refusal(error) ?? problem(400, 'invalid_input', 'Invalid evidence');
  }
  return databaseAction((connection) =>
    guarded(async () => result(await addEvidence(connection, id, input), 201)),
  );
}

/** Evidence is never deleted: `{ "withdrawn": true }` withdraws it. */
export async function withdrawEvidenceRoute(
  request: NextRequest,
  params: Promise<{ id: string; evidenceId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const { id: rawId, evidenceId: rawEvidence } = await params;
  const id = uuidOf(rawId);
  const evidenceId = uuidOf(rawEvidence);
  if (!id || !evidenceId) return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (
    !json ||
    typeof json !== 'object' ||
    Array.isArray(json) ||
    Object.keys(json).length !== 1 ||
    json.withdrawn !== true
  ) {
    return problem(400, 'invalid_input', 'Only { "withdrawn": true } is supported', 'withdrawn');
  }
  return databaseAction((connection) =>
    guarded(async () => result(await withdrawEvidence(connection, id, evidenceId))),
  );
}

export function rejectClaimsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
export function rejectClaimMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, PATCH');
}
export function rejectEvidenceMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
export function rejectEvidenceItemMethod(request: NextRequest) {
  return methodDenied(request, 'PATCH');
}
