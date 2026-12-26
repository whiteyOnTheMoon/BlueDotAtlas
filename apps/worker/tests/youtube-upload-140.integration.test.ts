import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { youtubeEnv } from '@bluedotatlas/core/youtube-upload';
import {
  activeYoutubeConnection,
  cancelYoutubeUpload,
  claimStudioRender,
  createProject,
  enqueueStudioRender,
  enqueueYoutubeUpload,
  finishStudioRender,
  latestYoutubeUpload,
  migrateDatabase,
  openDatabase,
  openToken,
  revokeYoutubeConnection,
  savePublishPackage,
  saveThumbnail,
  saveYoutubeConnection,
  sealToken,
  YoutubeUploadInvalid,
} from '@bluedotatlas/db';
import { runUploadTick } from '../src/youtube-upload-140.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const KEY = randomBytes(32).toString('base64');
const config = youtubeEnv({
  BDA_YOUTUBE_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
  BDA_YOUTUBE_CLIENT_SECRET: 'synthetic-secret-140',
  BDA_YOUTUBE_REDIRECT_URI: 'https://studio.example.org/api/v1/youtube/callback',
  BDA_YOUTUBE_TOKEN_KEY: KEY,
}).config!;

function jpeg1280() {
  const head = Buffer.from([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xd0, 0x05, 0x00, 0x03, 0x01, 0x22, 0x00, 0x02,
    0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
  return Buffer.concat([head, Buffer.alloc(3000), Buffer.from([0xff, 0xd9])]);
}

/** Film bytes behind the storage interface the worker uses. */
function memoryStorage(film: Buffer) {
  return {
    async openForStreaming() {
      return {
        size: film.length,
        stream: (start: number, end: number) => Readable.from([film.subarray(start, end + 1)]),
        close: async () => undefined,
      };
    },
  };
}

/** A synthetic Google: token, resumable session, chunk PUTs, thumbnail. Never the internet. */
function fakeGoogle(opts: {
  failChunkOnce?: boolean;
  thumbnailStatus?: number;
  tokenError?: boolean;
}) {
  const seen: { method: string; url: string; headers: Record<string, string> }[] = [];
  let received = Buffer.alloc(0);
  let metadata: Record<string, unknown> | null = null;
  let failed = false;
  const session =
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=SYN140';
  const f = (async (input: string | URL, init: RequestInit = {}) => {
    const u = String(input);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    seen.push({ method: init.method ?? 'GET', url: u, headers });
    if (u === 'https://oauth2.googleapis.com/token') {
      if (opts.tokenError) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      assert.match(String(init.body), /grant_type=refresh_token/);
      assert.match(String(init.body), /refresh_token=refresh-synthetic-140/);
      return Response.json({ access_token: 'access-synthetic', expires_in: 3600 });
    }
    assert.equal(headers.authorization, 'Bearer access-synthetic');
    if (
      u.startsWith('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=')
    ) {
      metadata = JSON.parse(String(init.body));
      return new Response(null, { status: 200, headers: { Location: session } });
    }
    if (u === session) {
      const range = headers['content-range'] ?? '';
      const status = /^bytes \*\/(\d+)$/.exec(range);
      if (status) {
        return received.length
          ? new Response(null, {
              status: 308,
              headers: { Range: `bytes=0-${received.length - 1}` },
            })
          : new Response(null, { status: 308 });
      }
      if (opts.failChunkOnce && !failed && received.length > 0) {
        failed = true;
        return Response.json({ error: { errors: [{ reason: 'backendError' }] } }, { status: 503 });
      }
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)!;
      assert.equal(Number(m[1]), received.length, 'chunks continue where YouTube stopped');
      received = Buffer.concat([received, Buffer.from(init.body as Buffer)]);
      if (received.length === Number(m[3])) return Response.json({ id: 'SynVid14000' });
      return new Response(null, {
        status: 308,
        headers: { Range: `bytes=0-${received.length - 1}` },
      });
    }
    if (
      u.startsWith(
        'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=SynVid14000',
      )
    ) {
      return new Response('{}', { status: opts.thumbnailStatus ?? 200 });
    }
    throw new Error('unexpected request ' + u);
  }) as typeof fetch;
  return { f, seen, received: () => received, metadata: () => metadata };
}

async function setup(conn: ReturnType<typeof openDatabase>) {
  await conn.pool.query(
    `UPDATE render_jobs SET status = 'cancelled', finished_at = NOW()
     WHERE status IN ('queued', 'running') AND manifest->>'kind' = 'studio_film_137'`,
  );
  await conn.pool.query(
    `UPDATE youtube_uploads SET status = 'cancelled' WHERE status IN ('queued', 'uploading')`,
  );
  const { project } = await createProject(conn, { title: 'YouTube 140 ' + randomUUID() });
  const job = await enqueueStudioRender(conn, project.id, {
    version: 'studio-render-137-v1',
    projectId: project.id,
    scenePlanVersion: 1,
    planHash: 'a'.repeat(64),
    scriptVersion: 1,
    takeId: randomUUID(),
    timingHash: 'b'.repeat(64),
    filmSeconds: 42,
    retryOf: null,
  });
  const claim = await claimStudioRender(conn);
  await finishStudioRender(conn, claim!, {
    storageKey: `rendered/jobs/${job.jobId}.mp4`,
    sha256: 'c'.repeat(64),
    sizeBytes: 1000,
    durationMs: 42000,
  });
  const thumb = await saveThumbnail(conn, project.id, job.jobId, jpeg1280());
  const base = {
    renderJobId: job.jobId,
    title: 'Synthetic drought film',
    description: 'Synthetic description.',
    tags: ['Synthetic', 'CI'],
    parts: {},
    thumbnailId: thumb.id,
  };
  await savePublishPackage(conn, project.id, { ...base, status: 'draft', expectedVersion: 0 });
  return { project, job, base };
}

test('140: token sealing, connection, queue guards, resumable private upload and thumbnail', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const sealed = sealToken('refresh-synthetic-140', KEY);
    assert.equal(openToken(sealed, KEY), 'refresh-synthetic-140');
    assert.throws(() => openToken({ ...sealed, tag: Buffer.alloc(16) }, KEY));
    assert.ok(!sealed.cipher.toString('utf8').includes('refresh'));

    await revokeYoutubeConnection(conn, null);
    const { project, base } = await setup(conn);
    await assert.rejects(
      enqueueYoutubeUpload(conn, project.id, 1),
      (e: unknown) => e instanceof YoutubeUploadInvalid && e.code === 'package_not_approved',
    );
    await savePublishPackage(conn, project.id, { ...base, status: 'approved', expectedVersion: 1 });
    await assert.rejects(enqueueYoutubeUpload(conn, project.id, 1), /package changed/);
    await assert.rejects(
      enqueueYoutubeUpload(conn, project.id, 2),
      (e: unknown) => e instanceof YoutubeUploadInvalid && e.code === 'not_connected',
    );

    await saveYoutubeConnection(conn, {
      channelId: 'UCsynthetic',
      channelTitle: 'Synthetic channel',
      refreshToken: 'old-token',
      scope: 'x',
      tokenKey: KEY,
    });
    await saveYoutubeConnection(conn, {
      channelId: 'UCsynthetic',
      channelTitle: 'Synthetic channel',
      refreshToken: 'refresh-synthetic-140',
      scope: 'https://www.googleapis.com/auth/youtube.upload',
      tokenKey: KEY,
    });
    const active = await conn.pool.query(
      'SELECT count(*)::int AS n FROM youtube_connections WHERE revoked_at IS NULL',
    );
    assert.equal(active.rows[0].n, 1, 'one active connection');
    assert.equal((await activeYoutubeConnection(conn))!.channelTitle, 'Synthetic channel');

    // Queue, cancel, queue again; the same package is not queued twice.
    const first = await enqueueYoutubeUpload(conn, project.id, 2);
    await assert.rejects(
      enqueueYoutubeUpload(conn, project.id, 2),
      (e: unknown) => e instanceof YoutubeUploadInvalid && e.code === 'upload_running',
    );
    assert.equal(await cancelYoutubeUpload(conn, project.id, first), true);
    await enqueueYoutubeUpload(conn, project.id, 2);

    // Upload: the first chunk lands, the second fails once (retry later), then it resumes.
    const film = randomBytes(700_000);
    const google = fakeGoogle({ failChunkOnce: true, thumbnailStatus: 403 });
    const deps = { fetch: google.f, storage: memoryStorage(film), config, chunkBytes: 256 * 1024 };
    const t1 = await runUploadTick(conn, deps);
    assert.equal(t1!.result, 'failed');
    assert.equal((t1 as { retry: boolean }).retry, true);
    let u = await latestYoutubeUpload(conn, project.id);
    assert.equal(u!.status, 'queued');
    assert.equal(u!.bytesSent, 256 * 1024);
    assert.equal(u!.errorCode, 'temporary');
    await conn.pool.query('UPDATE youtube_uploads SET available_at = now() WHERE id = $1', [u!.id]);
    const t2 = await runUploadTick(conn, deps);
    assert.equal(t2!.result, 'uploaded');
    u = await latestYoutubeUpload(conn, project.id);
    assert.equal(u!.status, 'uploaded');
    assert.equal(u!.youtubeVideoId, 'SynVid14000');
    assert.equal(u!.thumbnailSet, false);
    assert.match(u!.note!, /verified/);
    assert.ok(google.received().equals(film), 'YouTube received exactly the film');
    const meta = google.metadata() as {
      status: { privacyStatus: string };
      snippet: { title: string };
    };
    assert.equal(meta.status.privacyStatus, 'private');
    assert.equal(meta.snippet.title, 'Synthetic drought film');
    assert.equal(
      google.seen.filter((s) => s.url.includes('uploadType=resumable&part=')).length,
      1,
      'one session, resumed',
    );
    await assert.rejects(
      enqueueYoutubeUpload(conn, project.id, 2),
      (e: unknown) => e instanceof YoutubeUploadInvalid && e.code === 'already_uploaded',
    );
    assert.equal(await runUploadTick(conn, deps), null, 'nothing else is uploaded');

    // A revoked grant is a final failure that names the reason.
    const second = await setup(conn);
    await savePublishPackage(conn, second.project.id, {
      ...second.base,
      status: 'approved',
      expectedVersion: 1,
    });
    await enqueueYoutubeUpload(conn, second.project.id, 2);
    const bad = await runUploadTick(conn, { ...deps, fetch: fakeGoogle({ tokenError: true }).f });
    assert.equal(bad!.result, 'failed');
    const failed = await latestYoutubeUpload(conn, second.project.id);
    assert.equal(failed!.status, 'failed');
    assert.equal(failed!.errorCode, 'not_connected');

    // The database refuses foreign session URLs and a second active connection.
    await assert.rejects(
      conn.pool.query(
        `UPDATE youtube_uploads SET session_url = 'https://evil.example/x' WHERE id = $1`,
        [failed!.id],
      ),
      /youtube_uploads_bounded/,
    );
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO youtube_connections (channel_id, channel_title, token_cipher, token_iv, token_tag, scope)
         VALUES ('x', 'x', '\\x01', $1, $2, 'x')`,
        [Buffer.alloc(12), Buffer.alloc(16)],
      ),
      /youtube_connections_one_active/,
    );
  } finally {
    await revokeYoutubeConnection(conn, null).catch(() => null);
    await conn.pool.end();
  }
});
