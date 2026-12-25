import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { MAX_UPLOAD_ATTEMPTS, retryDelayMinutes } from '@bluedotatlas/core/youtube-upload';
import type { ReturnTypeOfOpenDatabase } from './types.js';
import { ProjectNotFound } from './project-service.js';

/**
 * Roadmap 140 (DEC-189): the YouTube connection (one channel, refresh token encrypted with a
 * key outside the database) and the queue of private uploads. An upload starts only from the
 * editor's click on an approved, current publish package; the worker leases one at a time.
 */
type Conn = ReturnTypeOfOpenDatabase;

export class YoutubeUploadInvalid extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'YoutubeUploadInvalid';
  }
}

function keyBytes(base64Key: string) {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('YouTube token key must be 32 bytes');
  return key;
}

export function sealToken(token: string, base64Key: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(base64Key), iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { cipher: data, iv, tag: cipher.getAuthTag() };
}

export function openToken(
  sealed: { cipher: Buffer; iv: Buffer; tag: Buffer },
  base64Key: string,
): string {
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(base64Key), sealed.iv);
  decipher.setAuthTag(sealed.tag);
  return Buffer.concat([decipher.update(sealed.cipher), decipher.final()]).toString('utf8');
}

export type YoutubeConnection = {
  id: string;
  channelId: string;
  channelTitle: string;
  createdAt: string;
};

export async function activeYoutubeConnection(conn: Conn): Promise<YoutubeConnection | null> {
  const r = await conn.pool.query(
    `SELECT id, channel_id, channel_title, created_at FROM youtube_connections
     WHERE revoked_at IS NULL LIMIT 1`,
  );
  const row = r.rows[0];
  return row
    ? {
        id: row.id,
        channelId: row.channel_id,
        channelTitle: row.channel_title,
        createdAt: new Date(row.created_at).toISOString(),
      }
    : null;
}

/** Replaces the active connection (the old one is marked revoked in the same transaction). */
export async function saveYoutubeConnection(
  conn: Conn,
  input: {
    channelId: string;
    channelTitle: string;
    refreshToken: string;
    scope: string;
    tokenKey: string;
  },
) {
  const sealed = sealToken(input.refreshToken, input.tokenKey);
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE youtube_connections SET revoked_at = now() WHERE revoked_at IS NULL',
    );
    const r = await client.query(
      `INSERT INTO youtube_connections (channel_id, channel_title, token_cipher, token_iv,
         token_tag, scope) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        input.channelId.slice(0, 64),
        input.channelTitle.slice(0, 200) || input.channelId,
        sealed.cipher,
        sealed.iv,
        sealed.tag,
        input.scope.slice(0, 500),
      ],
    );
    await client.query('COMMIT');
    return r.rows[0].id as string;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** The decrypted refresh token of a connection that is still active, else null. */
export async function youtubeRefreshToken(conn: Conn, connectionId: string, tokenKey: string) {
  const r = await conn.pool.query(
    `SELECT token_cipher, token_iv, token_tag FROM youtube_connections
     WHERE id = $1::uuid AND revoked_at IS NULL`,
    [connectionId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return openToken({ cipher: row.token_cipher, iv: row.token_iv, tag: row.token_tag }, tokenKey);
}

/** Marks the active connection revoked; returns its refresh token for the revoke call. */
export async function revokeYoutubeConnection(conn: Conn, tokenKey: string | null) {
  const r = await conn.pool.query(
    `UPDATE youtube_connections SET revoked_at = now() WHERE revoked_at IS NULL
     RETURNING token_cipher, token_iv, token_tag`,
  );
  const row = r.rows[0];
  if (!row || !tokenKey) return null;
  try {
    return openToken({ cipher: row.token_cipher, iv: row.token_iv, tag: row.token_tag }, tokenKey);
  } catch {
    return null;
  }
}

export type YoutubeUploadDto = {
  id: string;
  packageVersion: number;
  status: 'queued' | 'uploading' | 'uploaded' | 'failed' | 'cancelled';
  attempt: number;
  bytesSent: number;
  bytesTotal: number | null;
  youtubeVideoId: string | null;
  thumbnailSet: boolean | null;
  note: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  availableAt: string;
  finishedAt: string | null;
};

const UPLOAD_COLUMNS = `u.id, p.version AS package_version, u.status, u.attempt, u.bytes_sent,
  u.bytes_total, u.youtube_video_id, u.thumbnail_set, u.note, u.error_code, u.error_message,
  u.created_at, u.available_at, u.finished_at`;

function toUpload(row: Record<string, unknown>): YoutubeUploadDto {
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return {
    id: row.id as string,
    packageVersion: Number(row.package_version),
    status: row.status as YoutubeUploadDto['status'],
    attempt: Number(row.attempt),
    bytesSent: Number(row.bytes_sent),
    bytesTotal: row.bytes_total === null ? null : Number(row.bytes_total),
    youtubeVideoId: (row.youtube_video_id as string | null) ?? null,
    thumbnailSet: (row.thumbnail_set as boolean | null) ?? null,
    note: (row.note as string | null) ?? null,
    errorCode: (row.error_code as string | null) ?? null,
    errorMessage: (row.error_message as string | null) ?? null,
    createdAt: iso(row.created_at)!,
    availableAt: iso(row.available_at)!,
    finishedAt: iso(row.finished_at),
  };
}

export async function latestYoutubeUpload(conn: Conn, projectId: string) {
  const r = await conn.pool.query(
    `SELECT ${UPLOAD_COLUMNS} FROM youtube_uploads u
     JOIN publish_packages p ON p.id = u.package_id
     WHERE u.project_id = $1::uuid ORDER BY u.created_at DESC LIMIT 1`,
    [projectId],
  );
  return r.rows[0] ? toUpload(r.rows[0]) : null;
}

/**
 * Queues the private upload of the project's newest package. It must be approved and describe
 * the newest finished render; a YouTube connection must be active; an open or finished upload
 * of the same package is not queued twice.
 */
export async function enqueueYoutubeUpload(conn: Conn, projectId: string, packageVersion: number) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const project = await client.query(
      'SELECT id FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE',
      [projectId],
    );
    if (!project.rows[0]) throw new ProjectNotFound(projectId);
    const pkg = await client.query(
      `SELECT id, version, status, render_job_id FROM publish_packages
       WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
      [projectId],
    );
    const p = pkg.rows[0];
    if (!p || Number(p.version) !== packageVersion)
      throw new YoutubeUploadInvalid('package_changed', 'The package changed; reload the page.');
    if (p.status !== 'approved')
      throw new YoutubeUploadInvalid('package_not_approved', 'Approve the package first.');
    const render = await client.query(
      `SELECT id FROM render_jobs WHERE manifest->>'kind' = 'studio_film_137'
         AND manifest->>'projectId' = $1 AND status = 'succeeded' AND deleted_at IS NULL
       ORDER BY finished_at DESC NULLS LAST LIMIT 1`,
      [projectId],
    );
    if (render.rows[0]?.id !== p.render_job_id)
      throw new YoutubeUploadInvalid(
        'package_outdated',
        'The film was rendered again; approve a package for the new film first.',
      );
    const connection = await client.query(
      'SELECT id FROM youtube_connections WHERE revoked_at IS NULL LIMIT 1',
    );
    if (!connection.rows[0])
      throw new YoutubeUploadInvalid('not_connected', 'Connect the YouTube channel first.');
    const open = await client.query(
      `SELECT status FROM youtube_uploads WHERE package_id = $1
         AND status IN ('queued', 'uploading', 'uploaded') LIMIT 1`,
      [p.id],
    );
    if (open.rows[0])
      throw new YoutubeUploadInvalid(
        open.rows[0].status === 'uploaded' ? 'already_uploaded' : 'upload_running',
        open.rows[0].status === 'uploaded'
          ? 'This package is already on YouTube.'
          : 'The upload is already running.',
      );
    const r = await client.query(
      `INSERT INTO youtube_uploads (project_id, package_id, connection_id, status)
       VALUES ($1::uuid, $2, $3, 'queued') RETURNING id`,
      [projectId, p.id, connection.rows[0].id],
    );
    await client.query('COMMIT');
    return r.rows[0].id as string;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Cancels a queued upload, or one that failed and waits for a retry. */
export async function cancelYoutubeUpload(conn: Conn, projectId: string, uploadId: string) {
  const r = await conn.pool.query(
    `UPDATE youtube_uploads SET status = 'cancelled', finished_at = now(), lease_token = NULL
     WHERE id = $1::uuid AND project_id = $2::uuid AND status = 'queued' RETURNING id`,
    [uploadId, projectId],
  );
  return r.rowCount === 1;
}

export type YoutubeUploadClaim = {
  id: string;
  leaseToken: string;
  projectId: string;
  connectionId: string;
  attempt: number;
  sessionUrl: string | null;
  title: string;
  description: string;
  tags: string[];
  thumbnailId: string | null;
  storageKey: string;
};

const LEASE_MINUTES = 15;

/** Leases the next due upload (queued, or an expired lease of a crashed worker). */
export async function claimYoutubeUpload(conn: Conn): Promise<YoutubeUploadClaim | null> {
  const token = randomUUID();
  const r = await conn.pool.query(
    `UPDATE youtube_uploads u SET status = 'uploading', lease_token = $1::uuid,
       lease_expires_at = now() + make_interval(mins => ${LEASE_MINUTES}),
       attempt = u.attempt + 1, started_at = COALESCE(u.started_at, now())
     WHERE u.id = (
       SELECT id FROM youtube_uploads
       WHERE (status = 'queued' AND available_at <= now())
          OR (status = 'uploading' AND lease_expires_at < now() AND attempt < 10)
       ORDER BY available_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING u.id, u.project_id, u.connection_id, u.attempt, u.session_url, u.package_id`,
    [token],
  );
  const row = r.rows[0];
  if (!row) return null;
  const pkg = await conn.pool.query(
    `SELECT p.title, p.description, p.tags, p.thumbnail_id, a.storage_key
     FROM publish_packages p
     JOIN render_jobs j ON j.id = p.render_job_id
     JOIN videos v ON v.id = j.video_id
     JOIN artifacts a ON a.id = v.final_artifact_id
     WHERE p.id = $1`,
    [row.package_id],
  );
  const p = pkg.rows[0];
  if (!p) {
    await failYoutubeUpload(
      conn,
      { id: row.id, leaseToken: token, attempt: row.attempt },
      {
        code: 'film_missing',
        message: 'The film of this package is no longer available.',
        retry: false,
      },
    );
    return null;
  }
  return {
    id: row.id,
    leaseToken: token,
    projectId: row.project_id,
    connectionId: row.connection_id,
    attempt: Number(row.attempt),
    sessionUrl: row.session_url,
    title: p.title,
    description: p.description,
    tags: p.tags,
    thumbnailId: p.thumbnail_id,
    storageKey: p.storage_key,
  };
}

type Lease = { id: string; leaseToken: string };

/** Records progress and extends the lease; false when the lease was lost (stop). */
export async function youtubeUploadProgress(
  conn: Conn,
  lease: Lease,
  progress: { sessionUrl?: string; bytesSent?: number; bytesTotal?: number },
) {
  const r = await conn.pool.query(
    `UPDATE youtube_uploads SET
       session_url = COALESCE($3, session_url),
       bytes_sent = COALESCE($4, bytes_sent),
       bytes_total = COALESCE($5, bytes_total),
       lease_expires_at = now() + make_interval(mins => ${LEASE_MINUTES})
     WHERE id = $1::uuid AND lease_token = $2::uuid AND status = 'uploading'`,
    [
      lease.id,
      lease.leaseToken,
      progress.sessionUrl ?? null,
      progress.bytesSent ?? null,
      progress.bytesTotal ?? null,
    ],
  );
  return r.rowCount === 1;
}

export async function finishYoutubeUpload(
  conn: Conn,
  lease: Lease,
  result: { videoId: string; thumbnailSet: boolean; note: string | null },
) {
  const r = await conn.pool.query(
    `UPDATE youtube_uploads SET status = 'uploaded', youtube_video_id = $3, thumbnail_set = $4,
       note = $5, lease_token = NULL, lease_expires_at = NULL, session_url = NULL,
       bytes_sent = COALESCE(bytes_total, bytes_sent), error_code = NULL, error_message = NULL,
       finished_at = now()
     WHERE id = $1::uuid AND lease_token = $2::uuid AND status = 'uploading'`,
    [lease.id, lease.leaseToken, result.videoId, result.thumbnailSet, result.note],
  );
  return r.rowCount === 1;
}

/** A retryable failure waits with back-off (at most five tries); a final one ends the upload. */
export async function failYoutubeUpload(
  conn: Conn,
  lease: Lease & { attempt: number },
  failure: { code: string; message: string; retry: boolean },
) {
  const again = failure.retry && lease.attempt < MAX_UPLOAD_ATTEMPTS;
  const r = await conn.pool.query(
    `UPDATE youtube_uploads SET status = $3::text, error_code = $4, error_message = left($5, 500),
       lease_token = NULL, lease_expires_at = NULL,
       available_at = now() + make_interval(mins => $6::int),
       session_url = CASE WHEN $7::boolean THEN session_url ELSE NULL END,
       finished_at = CASE WHEN $3::text = 'failed' THEN now() ELSE NULL END
     WHERE id = $1::uuid AND lease_token = $2::uuid AND status = 'uploading'`,
    [
      lease.id,
      lease.leaseToken,
      again ? 'queued' : 'failed',
      failure.code.slice(0, 40),
      failure.message,
      retryDelayMinutes(lease.attempt, failure.code),
      again,
    ],
  );
  return r.rowCount === 1;
}
