import {
  classifyUploadError,
  confirmedBytes,
  GOOGLE_TOKEN_URL,
  nextChunk,
  UPLOAD_CHUNK_BYTES,
  type UploadFailure,
  videoResource,
  YOUTUBE_UPLOAD_API,
  type YoutubeEnv,
} from '@bluedotatlas/core/youtube-upload';
import {
  claimYoutubeUpload,
  failYoutubeUpload,
  finishYoutubeUpload,
  getThumbnail,
  type openDatabase,
  type YoutubeUploadClaim,
  youtubeRefreshToken,
  youtubeUploadProgress,
} from '@bluedotatlas/db';

/**
 * Roadmap 140 (DEC-189): uploads one queued publish package to YouTube as a PRIVATE video
 * (resumable upload, 8 MiB chunks), then sets the thumbnail. An interrupted upload continues
 * from the bytes YouTube confirmed. Only reached by the editor's click; never sets public.
 * Logs carry upload ids and reason codes only (no tokens, no titles).
 */
type Conn = ReturnType<typeof openDatabase>;
type Fetch = typeof fetch;
export type FilmStorage = {
  openForStreaming(key: string): Promise<{
    size: number;
    stream: (start: number, end: number) => NodeJS.ReadableStream;
    close: () => Promise<void>;
  }>;
};

class UploadError extends Error {
  constructor(readonly failure: UploadFailure) {
    super(failure.message);
  }
}
class LeaseLost extends Error {}

async function json(res: Response) {
  return (await res.json().catch(() => null)) as Record<string, unknown> | null;
}

async function call(f: Fetch, url: string, init: RequestInit) {
  try {
    return await f(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(300_000) });
  } catch {
    throw new UploadError(classifyUploadError(0, null));
  }
}

export async function accessToken(f: Fetch, config: YoutubeEnv, refreshToken: string) {
  const res = await call(f, GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  const body = await json(res);
  if (!res.ok || typeof body?.access_token !== 'string')
    throw new UploadError(classifyUploadError(res.status, body));
  return body.access_token;
}

async function readChunk(storage: FilmStorage, key: string, start: number, end: number) {
  const opened = await storage.openForStreaming(key);
  try {
    const parts: Buffer[] = [];
    for await (const part of opened.stream(start, end) as AsyncIterable<Buffer>) parts.push(part);
    return Buffer.concat(parts);
  } finally {
    await opened.close();
  }
}

/** Asks YouTube how many bytes of an interrupted session it already has. */
async function sessionStatus(f: Fetch, url: string, token: string, total: number) {
  const res = await call(f, url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Range': `bytes */${total}` },
  });
  if (res.status === 200 || res.status === 201) return { done: await json(res), confirmed: total };
  if (res.status === 308)
    return { done: null, confirmed: confirmedBytes(res.headers.get('range')) };
  if (res.status === 404 || res.status === 410) return null; // session expired: start again
  throw new UploadError(classifyUploadError(res.status, await json(res)));
}

export async function uploadOne(
  conn: Conn,
  claim: YoutubeUploadClaim,
  deps: { fetch: Fetch; storage: FilmStorage; config: YoutubeEnv; chunkBytes?: number },
): Promise<{ videoId: string; thumbnailSet: boolean; note: string | null }> {
  const f = deps.fetch;
  const lease = { id: claim.id, leaseToken: claim.leaseToken };
  const refresh = await youtubeRefreshToken(conn, claim.connectionId, deps.config.tokenKey);
  if (!refresh)
    throw new UploadError({
      code: 'not_connected',
      message: 'The YouTube connection was removed. Connect YouTube again.',
      retry: false,
    });
  let token = await accessToken(f, deps.config, refresh);
  const opened = await deps.storage.openForStreaming(claim.storageKey);
  const total = opened.size;
  await opened.close();

  let session = claim.sessionUrl;
  let confirmed = 0;
  let video: Record<string, unknown> | null = null;
  if (session) {
    const status = await sessionStatus(f, session, token, total);
    if (!status) session = null;
    else {
      confirmed = status.confirmed;
      video = status.done;
    }
  }
  if (!session && !video) {
    const res = await call(
      f,
      `${YOUTUBE_UPLOAD_API}/videos?uploadType=resumable&part=snippet,status`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(total),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify(
          videoResource({ title: claim.title, description: claim.description, tags: claim.tags }),
        ),
      },
    );
    const location = res.headers.get('location');
    if (!res.ok || !location?.startsWith(`${YOUTUBE_UPLOAD_API}/videos?`))
      throw new UploadError(classifyUploadError(res.status, await json(res)));
    session = location;
    confirmed = 0;
  }
  if (!(await youtubeUploadProgress(conn, lease, { sessionUrl: session!, bytesTotal: total })))
    throw new LeaseLost();

  let started = Date.now();
  for (
    let chunk = nextChunk(confirmed, total, deps.chunkBytes ?? UPLOAD_CHUNK_BYTES);
    chunk && !video;
  ) {
    // Access tokens live one hour; renew after 45 minutes of uploading.
    if (Date.now() - started > 45 * 60_000) {
      token = await accessToken(f, deps.config, refresh);
      started = Date.now();
    }
    const body = await readChunk(deps.storage, claim.storageKey, chunk.start, chunk.end);
    const res = await call(f, session!, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Length': String(body.length),
        'Content-Range': chunk.header,
      },
      body,
    });
    if (res.status === 200 || res.status === 201) {
      video = await json(res);
      confirmed = total;
    } else if (res.status === 308) {
      confirmed = confirmedBytes(res.headers.get('range'));
    } else {
      throw new UploadError(classifyUploadError(res.status, await json(res)));
    }
    if (!(await youtubeUploadProgress(conn, lease, { bytesSent: confirmed })))
      throw new LeaseLost();
    chunk = nextChunk(confirmed, total, deps.chunkBytes ?? UPLOAD_CHUNK_BYTES);
  }
  const videoId = typeof video?.id === 'string' ? video.id : null;
  if (!videoId)
    throw new UploadError({
      code: 'rejected',
      message: 'YouTube did not return a video id.',
      retry: true,
    });

  // The thumbnail is a hint, not a blocker: an unverified channel may not set custom ones.
  let thumbnailSet = false;
  let note: string | null = null;
  const thumb = claim.thumbnailId
    ? await getThumbnail(conn, claim.projectId, claim.thumbnailId)
    : null;
  if (thumb) {
    const res = await call(
      f,
      `${YOUTUBE_UPLOAD_API}/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' },
        body: thumb.jpeg,
      },
    ).catch(() => null);
    thumbnailSet = !!res?.ok;
    if (!thumbnailSet)
      note =
        res?.status === 403
          ? 'YouTube did not accept the custom thumbnail: the channel must be verified (phone) for custom thumbnails. Upload it in YouTube Studio.'
          : 'The thumbnail could not be set. Upload it in YouTube Studio.';
  }
  return { videoId, thumbnailSet, note };
}

/** One tick: claims at most one upload and runs it to its end or to a recorded failure. */
export async function runUploadTick(
  conn: Conn,
  deps: { fetch: Fetch; storage: FilmStorage; config: YoutubeEnv; chunkBytes?: number },
) {
  const claim = await claimYoutubeUpload(conn);
  if (!claim) return null;
  try {
    const result = await uploadOne(conn, claim, deps);
    await finishYoutubeUpload(conn, claim, result);
    return { id: claim.id, result: 'uploaded' as const, thumbnail: result.thumbnailSet };
  } catch (error) {
    if (error instanceof LeaseLost) return { id: claim.id, result: 'lease_lost' as const };
    const failure =
      error instanceof UploadError
        ? error.failure
        : { code: 'internal', message: 'The upload stopped unexpectedly.', retry: true };
    await failYoutubeUpload(conn, claim, failure);
    return { id: claim.id, result: 'failed' as const, code: failure.code, retry: failure.retry };
  }
}
