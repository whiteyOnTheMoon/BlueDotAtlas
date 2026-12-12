import { createHash } from 'node:crypto';
import type { ReturnTypeOfOpenDatabase } from './types.js';
import { assertRender046ExecutionEnvironment } from './render-046.js';

/**
 * Roadmap 063: register a privately rendered long film (Scene-Director V1, CLI
 * render on the VPS) as an unpublished video of a project, so the protected
 * 047 admin player can show it. Its own fixed manifest: no queue worker ever
 * claims it (the row is written as `succeeded`), rights stay `unreviewed`,
 * nothing is published.
 */
export const FILM_063_IMPORT_KIND = 'private_film_import_063';
export const FILM_063_IMPORT_MANIFEST = Object.freeze({
  kind: FILM_063_IMPORT_KIND,
  profile: '1080p30-h264-aac-scene-v1-longform',
  scope: 'PRIVATE_FILM_063_ONLY',
});
export const FILM_063_VARIANTS = Object.freeze(['v1', 'v2', 'v2g'] as const);
export type Film063Variant = (typeof FILM_063_VARIANTS)[number];
// DEC-083: long-film masters up to 1.5 GiB (12 min 1080p with headroom); the storage layer
// itself allows at most 2 GiB per file (policy MAX_SINGLE_WRITE_BYTES).
export const FILM_063_MAX_BYTES = 1536 * 1024 ** 2;
export const FILM_063_MIN_MS = 60_000;
export const FILM_063_MAX_MS = 12 * 60_000;

const manifestJson = JSON.stringify(FILM_063_IMPORT_MANIFEST);
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

/** Stable job id per project + film (SHA-256 based): a rerun never stores a second copy. */
export function film063JobId(sha256: string, projectId: string): string {
  if (!/^[a-f0-9]{64}$/.test(sha256) || !UUID.test(projectId))
    throw new Error('063 invalid film id');
  const h = createHash('sha256')
    .update(projectId + ':' + sha256)
    .digest('hex')
    .slice(0, 32)
    .split('');
  h[12] = '8'; // RFC 9562 version 8 (custom), variant 10xx
  h[16] = ((parseInt(h[16] as string, 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

export function film063Title(variant: Film063Variant): string {
  return `063 hurricane film ${variant} (private, not for publication)`;
}

/** Existing import of exactly this film for this project, if any. */
type Queryable = Pick<ReturnTypeOfOpenDatabase['pool'], 'query'>;

export async function findFilm063(
  db: Queryable,
  projectId: string,
  sha256: string,
): Promise<{ videoId: string; jobId: string } | null> {
  const rows = await db.query<{ video_id: string; id: string }>(
    `SELECT r.id, r.video_id FROM render_jobs r
     JOIN videos vd ON vd.id = r.video_id
     JOIN artifacts a ON a.id = vd.final_artifact_id
     WHERE vd.project_id = $1::uuid AND a.checksum_sha256 = $2 AND r.manifest = $3::jsonb
       AND r.status = 'succeeded' AND r.deleted_at IS NULL AND vd.deleted_at IS NULL
     LIMIT 1`,
    [projectId, sha256, manifestJson],
  );
  const row = rows.rows[0];
  return row ? { videoId: row.video_id, jobId: row.id } : null;
}

/**
 * Atomic: artifact + rendered video + succeeded job. The file must already be
 * stored privately at `rendered/jobs/<jobId>.mp4` (jobId from film063JobId).
 * Idempotent per project and SHA-256.
 */
export async function registerFilm063(
  connection: ReturnTypeOfOpenDatabase,
  input: {
    projectId: string;
    variant: Film063Variant;
    sha256: string;
    sizeBytes: number;
    durationMs: number;
  },
): Promise<{ videoId: string; jobId: string; created: boolean }> {
  assertRender046ExecutionEnvironment('pilot_film');
  const jobId = film063JobId(input.sha256, input.projectId);
  if (
    !UUID.test(input.projectId) ||
    !FILM_063_VARIANTS.includes(input.variant) ||
    !Number.isSafeInteger(input.sizeBytes) ||
    input.sizeBytes < 1 ||
    input.sizeBytes > FILM_063_MAX_BYTES ||
    !Number.isSafeInteger(input.durationMs) ||
    input.durationMs < FILM_063_MIN_MS ||
    input.durationMs > FILM_063_MAX_MS
  ) {
    throw new Error('063 invalid film import');
  }
  const client = await connection.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 63))', [
      input.projectId,
    ]);
    const existing = await findFilm063(client, input.projectId, input.sha256);
    if (existing) {
      await client.query('COMMIT');
      return { ...existing, created: false };
    }
    const version = await client.query<{ id: string }>(
      `SELECT v.id FROM project_versions v
       JOIN video_projects p ON p.id = v.project_id
       WHERE v.project_id = $1::uuid AND v.deleted_at IS NULL
         AND p.deleted_at IS NULL AND p.status <> 'archived'
       ORDER BY v.revision DESC LIMIT 1`,
      [input.projectId],
    );
    const versionId = version.rows[0]?.id;
    if (!versionId) throw new Error('063 project unavailable');
    const artifact = await client.query<{ id: string }>(
      `INSERT INTO artifacts (project_version_id, kind, rights_status, storage_key, checksum_sha256)
       VALUES ($1::uuid, 'render', 'unreviewed', $2, $3) RETURNING id`,
      [versionId, `rendered/jobs/${jobId}.mp4`, input.sha256],
    );
    const video = await client.query<{ id: string }>(
      `INSERT INTO videos (project_id, project_version_id, title, status, final_artifact_id, duration_ms)
       VALUES ($1::uuid, $2::uuid, $3, 'rendered', $4::uuid, $5) RETURNING id`,
      [
        input.projectId,
        versionId,
        film063Title(input.variant),
        artifact.rows[0]?.id,
        input.durationMs,
      ],
    );
    const videoId = video.rows[0]?.id;
    if (!videoId) throw new Error('063 video row not created');
    await client.query(
      `INSERT INTO render_jobs (id, project_version_id, video_id, manifest, status, progress_pct,
         attempt, max_attempts, started_at, finished_at, heartbeat_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::jsonb, 'succeeded', 100, 1, 1, NOW(), NOW(), NOW())`,
      [jobId, versionId, videoId, manifestJson],
    );
    await client.query('COMMIT');
    return { videoId, jobId, created: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
