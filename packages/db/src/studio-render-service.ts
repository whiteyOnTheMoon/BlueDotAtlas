import { randomUUID } from 'node:crypto';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 137 (DEC-168): studio render jobs on the shared render queue. A job freezes its
 * inputs (scene plan version and hash, take, timing hash, script version) in the manifest, so a
 * later change never alters a running or finished render. One active job per project; no
 * automatic retry: a retry is a new job that names the one it repeats. Every step is logged in
 * `render_job_events` (append-only). The job runs in the worker, independent of any browser.
 */
type Conn = ReturnTypeOfOpenDatabase;
type Queryable = { query: Conn['pool']['query'] };

export const STUDIO_KIND = 'studio_film_137';
const LEASE_SECONDS = 60;

export type StudioRenderManifest = {
  kind: typeof STUDIO_KIND;
  version: string;
  projectId: string;
  scenePlanVersion: number;
  planHash: string;
  scriptVersion: number;
  takeId: string;
  timingHash: string;
  filmSeconds: number;
  retryOf: string | null;
};

export type StudioRenderClaim = {
  id: string;
  videoId: string;
  leaseToken: string;
  manifest: StudioRenderManifest;
};

export class StudioRenderActive extends Error {
  constructor(readonly jobId: string) {
    super('A render of this project is already queued or running');
    this.name = 'StudioRenderActive';
  }
}
export class StudioRenderNotFound extends Error {
  constructor() {
    super('Render job not found');
    this.name = 'StudioRenderNotFound';
  }
}
export class StudioRenderState extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StudioRenderState';
  }
}

/**
 * Where studio renders may run: the VPS with `BDA_STUDIO_RENDER_137=TRUE` on the production
 * database, or an isolated test (disposable database and test storage). Nothing else.
 */
export function studioRenderEnabled(env: NodeJS.ProcessEnv = process.env) {
  if (env.BDA_STUDIO_RENDER_137 === 'TRUE') {
    try {
      const url = new URL(env.DATABASE_URL ?? '');
      return (
        env.NODE_ENV === 'production' &&
        env.BDA_DB_TEST !== '1' &&
        env.CI !== 'true' &&
        url.hostname === 'db' &&
        url.pathname === '/bluedotatlas'
      );
    } catch {
      return false;
    }
  }
  if (env.BDA_DB_TEST !== '1' || !env.BDA_046_TEST_STORAGE_ROOT) return false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/bda_test';
  } catch {
    return false;
  }
}

async function addEvent(
  db: Queryable,
  jobId: string,
  event: string,
  message: string,
  progressPct: number | null = null,
) {
  await db.query(
    `INSERT INTO render_job_events (job_id, seq, event, message, progress_pct)
     SELECT $1::uuid, COALESCE(MAX(seq), 0) + 1, $2, $3, $4
     FROM render_job_events WHERE job_id = $1::uuid`,
    [jobId, event, message.slice(0, 500), progressPct],
  );
}

async function inTx<T>(conn: Conn, fn: (c: Queryable) => Promise<T>) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Queues a studio render with frozen inputs. Refused while another one is active. */
export async function enqueueStudioRender(
  conn: Conn,
  projectId: string,
  manifest: Omit<StudioRenderManifest, 'kind'>,
) {
  return inTx(conn, async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 137))', [projectId]);
    const version = await db.query<{ id: string; title: string }>(
      `SELECT v.id, p.title FROM video_projects p
       JOIN project_versions v ON v.project_id = p.id AND v.revision = p.current_version
       WHERE p.id = $1::uuid AND p.deleted_at IS NULL AND v.deleted_at IS NULL
         AND p.status <> 'archived'`,
      [projectId],
    );
    if (!version.rows[0]) throw new StudioRenderNotFound();
    const active = await db.query<{ id: string }>(
      `SELECT r.id FROM render_jobs r JOIN project_versions v ON v.id = r.project_version_id
       WHERE v.project_id = $1::uuid AND r.manifest->>'kind' = $2
         AND r.status IN ('queued', 'running') AND r.deleted_at IS NULL LIMIT 1`,
      [projectId, STUDIO_KIND],
    );
    if (active.rows[0]) throw new StudioRenderActive(active.rows[0].id);
    const video = await db.query<{ id: string }>(
      `INSERT INTO videos (project_id, project_version_id, title, status)
       VALUES ($1::uuid, $2::uuid, $3, 'draft') RETURNING id`,
      [projectId, version.rows[0].id, version.rows[0].title.slice(0, 200)],
    );
    const full: StudioRenderManifest = { kind: STUDIO_KIND, ...manifest };
    const job = await db.query<{ id: string }>(
      `INSERT INTO render_jobs (project_version_id, video_id, manifest, max_attempts)
       VALUES ($1::uuid, $2::uuid, $3::jsonb, 1) RETURNING id`,
      [version.rows[0].id, video.rows[0]!.id, JSON.stringify(full)],
    );
    const jobId = job.rows[0]!.id;
    if (manifest.retryOf)
      await addEvent(db, jobId, 'retry', `Retry of render ${manifest.retryOf.slice(0, 8)}`);
    await addEvent(
      db,
      jobId,
      'queued',
      `Queued: scene plan v${manifest.scenePlanVersion}, script v${manifest.scriptVersion}, ${Math.round(manifest.filmSeconds)} s film`,
      0,
    );
    await db.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.render_started', $2::jsonb)`,
      [
        projectId,
        JSON.stringify({ jobId, retryOf: manifest.retryOf, planHash: manifest.planHash }),
      ],
    );
    return { jobId, videoId: video.rows[0]!.id };
  });
}

type JobRow = {
  id: string;
  status: string;
  progress_pct: number;
  error_code: string | null;
  manifest: StudioRenderManifest;
  video_id: string;
  video_status: string;
  duration_ms: number | null;
  cancel_requested_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
  created_at: Date;
};

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** The project's studio renders (newest first) with their logs. */
export async function listStudioRenders(conn: Conn, projectId: string, limit = 10) {
  const jobs = await conn.pool.query<JobRow>(
    `SELECT r.id, r.status, r.progress_pct, r.error_code, r.manifest, r.video_id,
       vd.status AS video_status, vd.duration_ms, r.cancel_requested_at, r.started_at,
       r.finished_at, r.created_at
     FROM render_jobs r
     JOIN project_versions v ON v.id = r.project_version_id
     JOIN videos vd ON vd.id = r.video_id
     WHERE v.project_id = $1::uuid AND r.manifest->>'kind' = $2 AND r.deleted_at IS NULL
     ORDER BY r.created_at DESC, r.id DESC LIMIT $3`,
    [projectId, STUDIO_KIND, limit],
  );
  const ids = jobs.rows.map((j) => j.id);
  const events = ids.length
    ? await conn.pool.query<{
        job_id: string;
        seq: number;
        event: string;
        message: string;
        progress_pct: number | null;
        created_at: Date;
      }>(
        `SELECT job_id, seq, event, message, progress_pct, created_at FROM render_job_events
         WHERE job_id = ANY($1::uuid[]) ORDER BY job_id, seq`,
        [ids],
      )
    : { rows: [] };
  return jobs.rows.map((j) => ({
    id: j.id,
    status: j.status,
    progressPct: Number(j.progress_pct),
    errorCode: j.error_code,
    cancelRequested: j.cancel_requested_at !== null,
    manifest: j.manifest,
    video: {
      id: j.video_id,
      ready: j.status === 'succeeded' && j.video_status === 'rendered',
      durationMs: j.duration_ms === null ? null : Number(j.duration_ms),
    },
    createdAt: iso(j.created_at)!,
    startedAt: iso(j.started_at),
    finishedAt: iso(j.finished_at),
    events: events.rows
      .filter((e) => e.job_id === j.id)
      .map((e) => ({
        seq: Number(e.seq),
        event: e.event,
        message: e.message,
        progressPct: e.progress_pct === null ? null : Number(e.progress_pct),
        createdAt: iso(e.created_at)!,
      })),
  }));
}

async function jobOf(db: Queryable, projectId: string, jobId: string, lock = false) {
  const r = await db.query<{ id: string; status: string; manifest: StudioRenderManifest }>(
    `SELECT r.id, r.status, r.manifest FROM render_jobs r
     JOIN project_versions v ON v.id = r.project_version_id
     WHERE r.id = $2::uuid AND v.project_id = $1::uuid AND r.manifest->>'kind' = $3
       AND r.deleted_at IS NULL ${lock ? 'FOR UPDATE OF r' : ''}`,
    [projectId, jobId, STUDIO_KIND],
  );
  if (!r.rows[0]) throw new StudioRenderNotFound();
  return r.rows[0];
}

/** Cancel: a queued job stops at once; a running one at the worker's next heartbeat. */
export async function cancelStudioRender(conn: Conn, projectId: string, jobId: string) {
  return inTx(conn, async (db) => {
    const job = await jobOf(db, projectId, jobId, true);
    if (job.status === 'queued') {
      await db.query(
        `UPDATE render_jobs SET status = 'cancelled', cancel_requested_at = NOW(),
           finished_at = NOW(), updated_at = NOW() WHERE id = $1::uuid`,
        [jobId],
      );
      await addEvent(db, jobId, 'cancel_requested', 'Cancel requested before the start');
      await addEvent(db, jobId, 'cancelled', 'Cancelled; nothing was rendered');
      return { status: 'cancelled' as const };
    }
    if (job.status === 'running') {
      const r = await db.query(
        `UPDATE render_jobs SET cancel_requested_at = NOW(), updated_at = NOW()
         WHERE id = $1::uuid AND cancel_requested_at IS NULL RETURNING id`,
        [jobId],
      );
      if (r.rowCount)
        await addEvent(
          db,
          jobId,
          'cancel_requested',
          'Cancel requested; the worker stops the render',
        );
      return { status: 'cancelling' as const };
    }
    throw new StudioRenderState('Only a queued or running render can be cancelled');
  });
}

/** The job a retry repeats: the latest one, and only when it failed or was cancelled. */
export async function retryableStudioRender(conn: Conn, projectId: string, jobId: string) {
  const job = await jobOf(conn.pool, projectId, jobId);
  const latest = await conn.pool.query<{ id: string }>(
    `SELECT r.id FROM render_jobs r JOIN project_versions v ON v.id = r.project_version_id
     WHERE v.project_id = $1::uuid AND r.manifest->>'kind' = $2 AND r.deleted_at IS NULL
     ORDER BY r.created_at DESC, r.id DESC LIMIT 1`,
    [projectId, STUDIO_KIND],
  );
  if (latest.rows[0]?.id !== jobId)
    throw new StudioRenderState('Only the latest render can be retried');
  if (!['failed', 'cancelled'].includes(job.status))
    throw new StudioRenderState('Only a failed or cancelled render can be retried');
  return job;
}

// ---- worker side ----

/** Expired leases (a worker died): failed, logged; never retried automatically. */
export async function recoverStudioRenders(conn: Conn) {
  return inTx(conn, async (db) => {
    const r = await db.query<{ id: string }>(
      `UPDATE render_jobs SET status = 'failed', error_code = 'lease_expired',
         lease_token = NULL, lease_expires_at = NULL, finished_at = NOW(), updated_at = NOW()
       WHERE status = 'running' AND lease_expires_at <= NOW() AND manifest->>'kind' = $1
       RETURNING id`,
      [STUDIO_KIND],
    );
    for (const row of r.rows)
      await addEvent(db, row.id, 'failed', 'The worker stopped answering (lease expired)');
    return r.rowCount ?? 0;
  });
}

export async function claimStudioRender(conn: Conn): Promise<StudioRenderClaim | null> {
  return inTx(conn, async (db) => {
    const rows = await db.query<{ id: string; video_id: string; manifest: StudioRenderManifest }>(
      `SELECT r.id, r.video_id, r.manifest FROM render_jobs r
       WHERE r.status = 'queued' AND r.manifest->>'kind' = $1 AND r.attempt < r.max_attempts
         AND r.available_at <= NOW() AND r.deleted_at IS NULL
       ORDER BY r.created_at ASC, r.id ASC FOR UPDATE SKIP LOCKED LIMIT 1`,
      [STUDIO_KIND],
    );
    const row = rows.rows[0];
    if (!row) return null;
    const leaseToken = randomUUID();
    await db.query(
      `UPDATE render_jobs SET status = 'running', attempt = attempt + 1, lease_token = $2::uuid,
         lease_expires_at = NOW() + make_interval(secs => $3), heartbeat_at = NOW(),
         started_at = NOW(), progress_pct = 1, updated_at = NOW()
       WHERE id = $1::uuid`,
      [row.id, leaseToken, LEASE_SECONDS],
    );
    await addEvent(db, row.id, 'started', 'The worker started the render', 1);
    return { id: row.id, videoId: row.video_id, leaseToken, manifest: row.manifest };
  });
}

/** Heartbeat with progress. Returns whether the lease is still owned and a cancel is wanted. */
export async function studioRenderHeartbeat(
  conn: Conn,
  claim: StudioRenderClaim,
  progressPct: number,
  message?: string,
) {
  const pct = Math.max(1, Math.min(99, Math.round(progressPct)));
  return inTx(conn, async (db) => {
    const r = await db.query<{ cancel_requested_at: Date | null }>(
      `UPDATE render_jobs SET heartbeat_at = NOW(),
         lease_expires_at = NOW() + make_interval(secs => $3),
         progress_pct = GREATEST(progress_pct, $4), updated_at = NOW()
       WHERE id = $1::uuid AND lease_token = $2::uuid AND status = 'running'
         AND lease_expires_at > NOW()
       RETURNING cancel_requested_at`,
      [claim.id, claim.leaseToken, LEASE_SECONDS, pct],
    );
    if (!r.rows[0]) return { owned: false, cancel: false };
    if (message) await addEvent(db, claim.id, 'progress', message, pct);
    return { owned: true, cancel: r.rows[0].cancel_requested_at !== null };
  });
}

async function closeJob(
  conn: Conn,
  claim: StudioRenderClaim,
  status: 'failed' | 'cancelled',
  code: string | null,
  message: string,
) {
  return inTx(conn, async (db) => {
    const r = await db.query(
      `UPDATE render_jobs SET status = $3, error_code = $4, lease_token = NULL,
         lease_expires_at = NULL, finished_at = NOW(), updated_at = NOW()
       WHERE id = $1::uuid AND lease_token = $2::uuid AND status = 'running' RETURNING id`,
      [claim.id, claim.leaseToken, status, code],
    );
    if (r.rowCount) await addEvent(db, claim.id, status, message);
    return r.rowCount === 1;
  });
}

export const failStudioRender = (
  conn: Conn,
  claim: StudioRenderClaim,
  code: string,
  message: string,
) => closeJob(conn, claim, 'failed', code.slice(0, 60), message);

export const cancelRunningStudioRender = (conn: Conn, claim: StudioRenderClaim) =>
  closeJob(
    conn,
    claim,
    'cancelled',
    null,
    'Cancelled by the editor; the partial render was discarded',
  );

/** Artifact + video + job success commit atomically after the film checks. */
export async function finishStudioRender(
  conn: Conn,
  claim: StudioRenderClaim,
  file: { storageKey: string; sha256: string; sizeBytes: number; durationMs: number },
) {
  if (
    file.storageKey !== `rendered/jobs/${claim.id}.mp4` ||
    !/^[a-f0-9]{64}$/.test(file.sha256) ||
    !Number.isSafeInteger(file.sizeBytes) ||
    file.sizeBytes <= 0 ||
    !Number.isSafeInteger(file.durationMs) ||
    file.durationMs < 1000
  )
    throw new Error('137 invalid committed output');
  return inTx(conn, async (db) => {
    const current = await db.query<{ project_version_id: string }>(
      `SELECT project_version_id FROM render_jobs WHERE id = $1::uuid AND lease_token = $2::uuid
         AND status = 'running' AND lease_expires_at > NOW() FOR UPDATE`,
      [claim.id, claim.leaseToken],
    );
    if (!current.rows[0]) return false;
    const artifact = await db.query<{ id: string }>(
      `INSERT INTO artifacts (project_version_id, kind, rights_status, storage_key, checksum_sha256)
       VALUES ($1::uuid, 'render', 'unreviewed', $2, $3) RETURNING id`,
      [current.rows[0].project_version_id, file.storageKey, file.sha256],
    );
    const video = await db.query(
      `UPDATE videos SET status = 'rendered', final_artifact_id = $2::uuid, duration_ms = $3,
         updated_at = NOW()
       WHERE id = $1::uuid AND status = 'draft' AND final_artifact_id IS NULL RETURNING id`,
      [claim.videoId, artifact.rows[0]!.id, file.durationMs],
    );
    if (video.rowCount !== 1) throw new Error('137 video already finalized');
    await db.query(
      `UPDATE render_jobs SET status = 'succeeded', progress_pct = 100, finished_at = NOW(),
         updated_at = NOW(), lease_token = NULL, lease_expires_at = NULL, error_code = NULL
       WHERE id = $1::uuid`,
      [claim.id],
    );
    await addEvent(
      db,
      claim.id,
      'succeeded',
      `Finished: ${(file.durationMs / 1000).toFixed(1)} s, ${(file.sizeBytes / 1e6).toFixed(1)} MB, SHA-256 ${file.sha256.slice(0, 12)}…`,
      100,
    );
    return true;
  });
}
