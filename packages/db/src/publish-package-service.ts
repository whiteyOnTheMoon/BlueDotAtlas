import { createHash } from 'node:crypto';
import type { ReturnTypeOfOpenDatabase } from './types.js';
import { ProjectNotFound } from './project-service.js';

/**
 * Roadmap 141 (DEC-188): publish package and thumbnail of a rendered film. Both are
 * append-only: every save is a new version, the newest counts. Approving stores the same
 * content once more as `approved` (it needs a thumbnail); any later edit is a new draft. A
 * package always names the studio render it describes; a newer render needs a new package.
 */
type Conn = ReturnTypeOfOpenDatabase;

export class PublishPackageConflict extends Error {
  constructor(readonly currentVersion: number) {
    super(`The package changed meanwhile (now version ${currentVersion})`);
    this.name = 'PublishPackageConflict';
  }
}
export class PublishPackageInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublishPackageInvalid';
  }
}

export type PublishRender = {
  jobId: string;
  videoId: string;
  scenePlanVersion: number;
  scriptVersion: number;
  durationMs: number | null;
  finishedAt: string | null;
};

export type PublishPackageDto = {
  version: number;
  renderJobId: string;
  title: string;
  description: string;
  tags: string[];
  parts: Record<string, unknown>;
  thumbnailId: string | null;
  status: 'draft' | 'approved';
  createdAt: string;
};

async function assertProject(conn: Conn, projectId: string) {
  const r = await conn.pool.query(
    'SELECT 1 FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
    [projectId],
  );
  if (!r.rows[0]) throw new ProjectNotFound(projectId);
}

/** The newest finished studio render (137) of the project, or null. */
export async function latestFinishedRender(
  conn: Conn,
  projectId: string,
): Promise<PublishRender | null> {
  await assertProject(conn, projectId);
  const r = await conn.pool.query<{
    id: string;
    video_id: string;
    manifest: { scenePlanVersion: number; scriptVersion: number };
    duration_ms: number | null;
    finished_at: Date | null;
  }>(
    `SELECT r.id, r.video_id, r.manifest, vd.duration_ms, r.finished_at
     FROM render_jobs r
     JOIN project_versions v ON v.id = r.project_version_id
     JOIN videos vd ON vd.id = r.video_id
     WHERE v.project_id = $1::uuid AND r.manifest->>'kind' = 'studio_film_137'
       AND r.status = 'succeeded' AND vd.status = 'rendered' AND r.deleted_at IS NULL
     ORDER BY r.finished_at DESC NULLS LAST, r.created_at DESC LIMIT 1`,
    [projectId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    jobId: row.id,
    videoId: row.video_id,
    scenePlanVersion: Number(row.manifest.scenePlanVersion),
    scriptVersion: Number(row.manifest.scriptVersion),
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
  };
}

/** The saved scene plan of a render (its frozen version). */
export async function scenePlanVersion(conn: Conn, projectId: string, version: number) {
  const r = await conn.pool.query<{ plan: Record<string, unknown> }>(
    'SELECT plan FROM scene_plans WHERE project_id = $1::uuid AND version = $2',
    [projectId, version],
  );
  return r.rows[0]?.plan ?? null;
}

const toDto = (r: {
  version: number;
  render_job_id: string;
  title: string;
  description: string;
  tags: string[];
  parts: Record<string, unknown>;
  thumbnail_id: string | null;
  status: 'draft' | 'approved';
  created_at: Date;
}): PublishPackageDto => ({
  version: Number(r.version),
  renderJobId: r.render_job_id,
  title: r.title,
  description: r.description,
  tags: r.tags,
  parts: r.parts,
  thumbnailId: r.thumbnail_id,
  status: r.status,
  createdAt: new Date(r.created_at).toISOString(),
});

export async function getPublishPackage(conn: Conn, projectId: string) {
  await assertProject(conn, projectId);
  const r = await conn.pool.query(
    `SELECT version, render_job_id, title, description, tags, parts, thumbnail_id, status,
       created_at FROM publish_packages WHERE project_id = $1::uuid
     ORDER BY version DESC LIMIT 1`,
    [projectId],
  );
  return r.rows[0] ? toDto(r.rows[0]) : null;
}

/** Saves the next version; `expectedVersion` (0 for the first) guards concurrent edits. */
export async function savePublishPackage(
  conn: Conn,
  projectId: string,
  input: {
    renderJobId: string;
    title: string;
    description: string;
    tags: string[];
    parts: Record<string, unknown>;
    thumbnailId: string | null;
    status: 'draft' | 'approved';
    expectedVersion: number;
  },
) {
  await assertProject(conn, projectId);
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM video_projects WHERE id = $1::uuid FOR UPDATE', [projectId]);
    const cur = await client.query<{ version: number }>(
      'SELECT COALESCE(MAX(version), 0)::int AS version FROM publish_packages WHERE project_id = $1::uuid',
      [projectId],
    );
    const current = Number(cur.rows[0]!.version);
    if (current !== input.expectedVersion) throw new PublishPackageConflict(current);
    const job = await client.query(
      `SELECT 1 FROM render_jobs r JOIN project_versions v ON v.id = r.project_version_id
       WHERE r.id = $2::uuid AND v.project_id = $1::uuid AND r.status = 'succeeded'`,
      [projectId, input.renderJobId],
    );
    if (!job.rows[0])
      throw new PublishPackageInvalid('The render is not a finished render of this project');
    if (input.thumbnailId) {
      const t = await client.query(
        'SELECT 1 FROM publish_thumbnails WHERE id = $1::uuid AND project_id = $2::uuid AND render_job_id = $3::uuid',
        [input.thumbnailId, projectId, input.renderJobId],
      );
      if (!t.rows[0])
        throw new PublishPackageInvalid('The thumbnail does not belong to this render');
    }
    if (input.status === 'approved' && !input.thumbnailId)
      throw new PublishPackageInvalid('Approving needs a thumbnail');
    const saved = await client.query(
      `INSERT INTO publish_packages (project_id, version, render_job_id, title, description, tags,
         parts, thumbnail_id, status)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6::jsonb, $7::jsonb, $8::uuid, $9)
       RETURNING version, render_job_id, title, description, tags, parts, thumbnail_id, status,
         created_at`,
      [
        projectId,
        current + 1,
        input.renderJobId,
        input.title,
        input.description,
        JSON.stringify(input.tags),
        JSON.stringify(input.parts),
        input.thumbnailId,
        input.status,
      ],
    );
    await client.query('COMMIT');
    return toDto(saved.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Width and height from a baseline or progressive JPEG header; null when it is no JPEG. */
export function jpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1]!;
    const length = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3)
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

export async function saveThumbnail(
  conn: Conn,
  projectId: string,
  renderJobId: string,
  jpeg: Buffer,
) {
  await assertProject(conn, projectId);
  const size = jpegSize(jpeg);
  if (!size) throw new PublishPackageInvalid('The thumbnail must be a JPEG');
  if (size.width !== 1280 || size.height !== 720)
    throw new PublishPackageInvalid('The thumbnail must be 1280×720');
  if (jpeg.length < 1000 || jpeg.length > 2 * 1024 * 1024)
    throw new PublishPackageInvalid('The thumbnail must be between 1 KB and 2 MB');
  const job = await conn.pool.query(
    `SELECT 1 FROM render_jobs r JOIN project_versions v ON v.id = r.project_version_id
     WHERE r.id = $2::uuid AND v.project_id = $1::uuid AND r.status = 'succeeded'`,
    [projectId, renderJobId],
  );
  if (!job.rows[0])
    throw new PublishPackageInvalid('The render is not a finished render of this project');
  const sha256 = createHash('sha256').update(jpeg).digest('hex');
  const r = await conn.pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO publish_thumbnails (project_id, render_job_id, jpeg, sha256, width, height)
     VALUES ($1::uuid, $2::uuid, $3, $4, 1280, 720) RETURNING id, created_at`,
    [projectId, renderJobId, jpeg, sha256],
  );
  return { id: r.rows[0]!.id, sha256, sizeBytes: jpeg.length };
}

export async function getThumbnail(conn: Conn, projectId: string, thumbnailId: string) {
  const r = await conn.pool.query<{ jpeg: Buffer; sha256: string }>(
    'SELECT jpeg, sha256 FROM publish_thumbnails WHERE id = $1::uuid AND project_id = $2::uuid',
    [thumbnailId, projectId],
  );
  return r.rows[0] ?? null;
}
