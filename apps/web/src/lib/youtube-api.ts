import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import {
  consentUrl,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  studioUrl,
  YOUTUBE_API,
  YOUTUBE_SCOPE,
  youtubeEnv,
} from '@bluedotatlas/core/youtube-upload';
import {
  activeYoutubeConnection,
  cancelYoutubeUpload,
  enqueueYoutubeUpload,
  latestYoutubeUpload,
  parseApiUuid,
  ProjectNotFound,
  revokeYoutubeConnection,
  saveYoutubeConnection,
  YoutubeUploadInvalid,
} from '@bluedotatlas/db/api';
import { sameOrigin } from './admin-auth';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 140 (DEC-189): connect the studio's YouTube channel (OAuth with PKCE, refresh token
 * stored encrypted) and queue the PRIVATE upload of an approved publish package. The upload
 * itself runs in the `youtube-upload` worker. Nothing here makes a video public; that stays a
 * manual step in YouTube Studio. Client id, secret and token key live only in the private
 * `.private-046/secrets/.env.youtube` file and are never sent to the browser.
 */
const STATE_COOKIE = 'bda_youtube_oauth';
const config = () => youtubeEnv(process.env);

export async function readYoutubeRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const { config: c, missing } = config();
  return databaseAction(async (connection) =>
    result({
      configured: !!c,
      missing,
      redirectUri: c?.redirectUri ?? null,
      connection: await activeYoutubeConnection(connection),
    }),
  );
}

const base64url = (b: Buffer) => b.toString('base64url');

export async function connectYoutubeRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (!sameOrigin(request)) return problem(403, 'forbidden', 'Cross-origin request refused');
  const { config: c } = config();
  if (!c)
    return problem(409, 'not_configured', 'YouTube is not set up on this server (see the guide).');
  const state = base64url(randomBytes(24));
  const verifier = base64url(randomBytes(48));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  const response = result({ url: consentUrl(c, state, challenge) });
  response.cookies.set(STATE_COOKIE, `${state}.${verifier}`, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/api/v1/youtube/callback',
    maxAge: 600,
  });
  return response;
}

function back(request: NextRequest, outcome: string) {
  const { config: c } = config();
  const origin = c ? new URL(c.redirectUri).origin : request.nextUrl.origin;
  const res = NextResponse.redirect(`${origin}/admin/youtube?result=${outcome}`, 303);
  res.cookies.set(STATE_COOKIE, '', { path: '/api/v1/youtube/callback', maxAge: 0 });
  return res;
}

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Google sends the browser back here with `code` and `state` after the consent. */
export async function youtubeCallbackRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  const { config: c } = config();
  if (!c) return back(request, 'not_configured');
  const q = request.nextUrl.searchParams;
  if (q.get('error')) return back(request, 'declined');
  const cookie = (await cookies()).get(STATE_COOKIE)?.value ?? '';
  const [state, verifier] = cookie.split('.');
  const code = q.get('code') ?? '';
  if (!state || !verifier || !code || !same(state, q.get('state') ?? ''))
    return back(request, 'state_mismatch');
  const token = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: c.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }).toString(),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  const tokens = (await token?.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
  } | null;
  if (!token?.ok || !tokens?.access_token) return back(request, 'token_failed');
  if (!tokens.refresh_token) return back(request, 'no_refresh_token');
  if (!tokens.scope?.split(' ').includes(YOUTUBE_SCOPE)) return back(request, 'scope_missing');
  const channel = await fetch(`${YOUTUBE_API}/channels?part=snippet&mine=true`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  const ch = (await channel?.json().catch(() => null)) as {
    items?: { id?: string; snippet?: { title?: string } }[];
  } | null;
  const item = ch?.items?.[0];
  if (!channel?.ok || !item?.id) return back(request, 'no_channel');
  return databaseAction(async (connection) => {
    await saveYoutubeConnection(connection, {
      channelId: item.id!,
      channelTitle: item.snippet?.title ?? item.id!,
      refreshToken: tokens.refresh_token!,
      scope: tokens.scope ?? YOUTUBE_SCOPE,
      tokenKey: c.tokenKey,
    });
    return back(request, 'connected') as NextResponse;
  });
}

export async function disconnectYoutubeRoute(request: NextRequest) {
  const denied = await adminGate();
  if (denied) return denied;
  if (!sameOrigin(request)) return problem(403, 'forbidden', 'Cross-origin request refused');
  const { config: c } = config();
  return databaseAction(async (connection) => {
    const refresh = await revokeYoutubeConnection(connection, c?.tokenKey ?? null);
    // Google forgets the grant too (best effort; the token is unusable here either way).
    if (refresh)
      await fetch(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refresh }).toString(),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
    return result({ connection: null });
  });
}

/** The upload state for step 8 (also part of GET /publish). */
export async function youtubeUploadState(
  connection: Parameters<Parameters<typeof databaseAction>[0]>[0],
  projectId: string,
) {
  const { config: c } = config();
  const upload = await latestYoutubeUpload(connection, projectId);
  return {
    configured: !!c,
    connection: await activeYoutubeConnection(connection),
    upload: upload
      ? {
          ...upload,
          studioUrl: upload.youtubeVideoId ? studioUrl(upload.youtubeVideoId) : null,
        }
      : null,
  };
}

export async function readYoutubeUploadRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  }
  return databaseAction(async (connection) => {
    try {
      return result(await youtubeUploadState(connection, id));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Project not found');
      throw error;
    }
  });
}

export async function youtubeUploadRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  }
  const input = body.json as Record<string, unknown>;
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return problem(400, 'invalid_input', 'JSON object required');
  const keys = Object.keys(input ?? {});
  if (keys.some((k) => !['packageVersion', 'cancel'].includes(k)))
    return problem(400, 'invalid_input', 'Unknown field', keys.join(','));
  return databaseAction(async (connection) => {
    try {
      if (typeof input.cancel === 'string') {
        let uploadId: string;
        try {
          uploadId = parseApiUuid(input.cancel);
        } catch {
          return problem(400, 'invalid_input', 'Invalid upload identifier', 'cancel');
        }
        const ok = await cancelYoutubeUpload(connection, id, uploadId);
        if (!ok) return problem(409, 'not_cancellable', 'Only a waiting upload can be cancelled.');
        return result(await youtubeUploadState(connection, id));
      }
      if (!Number.isSafeInteger(input.packageVersion) || (input.packageVersion as number) < 1)
        return problem(400, 'invalid_input', 'packageVersion is required', 'packageVersion');
      if (!config().config)
        return problem(409, 'not_configured', 'YouTube is not set up on this server.');
      await enqueueYoutubeUpload(connection, id, input.packageVersion as number);
      return result(await youtubeUploadState(connection, id), 202);
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Project not found');
      if (error instanceof YoutubeUploadInvalid) return problem(409, error.code, error.message);
      throw error;
    }
  });
}

export function rejectYoutubeMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
export function rejectYoutubeActionMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
export function rejectYoutubeUploadMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
export function rejectYoutubeCallbackMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
