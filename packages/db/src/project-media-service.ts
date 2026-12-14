import {
  GALLERY_LIMIT,
  meetsResolution,
  RESOLUTION_MIN_EDGE,
  type GalleryQuery,
  type MediaDecisionInput,
  type ProjectMediaDecision,
} from '@bluedotatlas/core/media-gallery';
import {
  ASSET_SELECT,
  MediaAssetNotFound,
  toMediaAssetDto,
  type AssetRow,
  type MediaAssetDto,
} from './media-asset-service.js';
import { UPLOAD_FORMATS, type UploadFormat } from '@bluedotatlas/core/media-upload';
import { requestMediaCache } from './media-cache-service.js';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 104: the media of one project (studio step 4). Each library asset can be approved
 * or rejected for the project, or removed again (no decision). A decision is editorial: the
 * rights gate (097) is unchanged and stays the only gate for the film. Changes are audited
 * and impossible while the project is in review, approved or archived.
 */
export class ProjectMediaLocked extends Error {
  constructor() {
    super('Project media cannot be changed in the current project status');
    this.name = 'ProjectMediaLocked';
  }
}

export type ProjectMediaItemDto = MediaAssetDto & {
  /** The project's decision (null: not decided). */
  decision: ProjectMediaDecision | null;
  decisionNote: string | null;
  decidedAt: string | null;
  /** A local file can be streamed: an accepted own upload (103) or a ready cache entry (105). */
  hasLibraryFile: boolean;
  /** Roadmap 105: the provider file's cache state (null: not requested). */
  cache: { status: string; reason: string | null } | null;
};

type Row = AssetRow & {
  decision: ProjectMediaDecision | null;
  decision_note: string | null;
  decided_at: Date | null;
  has_library_file: boolean;
  cache_status: string | null;
  cache_reason: string | null;
};

async function projectStatus(
  db: { query: ReturnTypeOfOpenDatabase['pool']['query'] },
  id: string,
  lock = false,
) {
  const result = await db.query<{ status: string }>(
    `SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0].status;
}

const likePattern = (text: string) => '%' + text.replace(/[\\%_]/g, (c) => '\\' + c) + '%';

/**
 * The gallery: library assets (newest first, at most 200) with this project's decision.
 * Text, kind, provider and resolution filter in SQL; rights and decision on the result.
 */
export async function listProjectMedia(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  query: GalleryQuery,
) {
  const status = await projectStatus(conn.pool, projectId);
  const result = await conn.pool.query<Row>(
    `SELECT s.*, pm.decision, pm.note AS decision_note, pm.decided_at,
       (EXISTS (SELECT 1 FROM media_uploads u WHERE u.asset_id = s.id AND u.status = 'accepted')
        OR mc.status = 'ready') AS has_library_file,
       mc.status AS cache_status, mc.reason AS cache_reason
     FROM (${ASSET_SELECT}) s
     LEFT JOIN project_media pm ON pm.asset_id = s.id AND pm.project_id = $1::uuid
     LEFT JOIN media_cache mc ON mc.asset_id = s.id
     WHERE ($2::text IS NULL OR s.title ILIKE $2 OR s.creator ILIKE $2
            OR s.provider_asset_id ILIKE $2)
       AND ($3::bda_media_kind IS NULL OR s.kind = $3::bda_media_kind)
       AND ($4::text IS NULL OR s.provider = $4::text)
       AND ($5::integer = 0 OR LEAST(s.width, s.height) >= $5::integer)
     ORDER BY s.created_at DESC, s.id
     LIMIT ${GALLERY_LIMIT}`,
    [
      projectId,
      query.q ? likePattern(query.q) : null,
      query.kind,
      query.provider,
      RESOLUTION_MIN_EDGE[query.resolution],
    ],
  );
  const now = new Date();
  const items: ProjectMediaItemDto[] = result.rows
    .map((r) => ({
      ...toMediaAssetDto(r, now),
      decision: r.decision,
      decisionNote: r.decision_note,
      decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
      hasLibraryFile: r.has_library_file,
      cache: r.cache_status ? { status: r.cache_status, reason: r.cache_reason } : null,
    }))
    .filter((a) => meetsResolution(a.width, a.height, query.resolution))
    .filter((a) => query.rights === 'any' || a.rights.film.status === query.rights)
    .filter(
      (a) =>
        query.decision === 'any' ||
        (query.decision === 'open' ? a.decision === null : a.decision === query.decision),
    );
  const totals = await conn.pool.query<{ decision: ProjectMediaDecision; n: number }>(
    `SELECT decision, count(*)::integer AS n FROM project_media WHERE project_id = $1::uuid
     GROUP BY decision`,
    [projectId],
  );
  const providers = await conn.pool.query<{ provider: string }>(
    'SELECT DISTINCT provider FROM media_assets ORDER BY provider',
  );
  const count = (d: ProjectMediaDecision) => totals.rows.find((r) => r.decision === d)?.n ?? 0;
  const approved = await conn.pool.query<AssetRow>(
    `SELECT a.* FROM project_media pm JOIN (${ASSET_SELECT}) a ON a.id = pm.asset_id
     WHERE pm.project_id = $1::uuid AND pm.decision = 'approved'`,
    [projectId],
  );
  return {
    projectId,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(status),
    items,
    limit: GALLERY_LIMIT,
    providers: providers.rows.map((r) => r.provider),
    totals: { approved: count('approved'), rejected: count('rejected') },
    /** Approved for the project but not (yet) usable in the film by the rights gate. */
    approvedRightsPending: approved.rows.filter((r) => !toMediaAssetDto(r, now).rights.film.usable)
      .length,
  };
}

/** Approves, rejects or removes several assets for the project at once (all or nothing). */
export async function decideProjectMedia(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: MediaDecisionInput,
) {
  const client = await conn.pool.connect();
  let changed = 0;
  try {
    await client.query('BEGIN');
    const status = await projectStatus(client, projectId, true);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(status))
      throw new ProjectMediaLocked();
    const found = await client.query<{ id: string }>(
      'SELECT id FROM media_assets WHERE id = ANY($1::uuid[])',
      [input.assetIds],
    );
    if (found.rowCount !== input.assetIds.length) throw new MediaAssetNotFound();
    if (input.decision === 'remove') {
      const removed = await client.query(
        'DELETE FROM project_media WHERE project_id = $1::uuid AND asset_id = ANY($2::uuid[])',
        [projectId, input.assetIds],
      );
      changed = removed.rowCount ?? 0;
    } else {
      const upserted = await client.query(
        `INSERT INTO project_media (project_id, asset_id, decision, note)
         SELECT $1::uuid, x, $3, $4 FROM unnest($2::uuid[]) AS x
         ON CONFLICT (project_id, asset_id) DO UPDATE
           SET decision = EXCLUDED.decision, note = EXCLUDED.note, decided_at = now()
           WHERE project_media.decision IS DISTINCT FROM EXCLUDED.decision
              OR project_media.note IS DISTINCT FROM EXCLUDED.note`,
        [projectId, input.assetIds, input.decision, input.note],
      );
      changed = upserted.rowCount ?? 0;
    }
    if (changed) {
      await client.query(
        `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
         VALUES ($1::uuid, 'project', $1::uuid, 'project.media_decision', $2::jsonb)`,
        [
          projectId,
          JSON.stringify({
            decision: input.decision,
            assetIds: input.assetIds,
            note: input.note,
            changed,
          }),
        ],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  // Roadmap 105: approved provider files are fetched into the local cache (own uploads are
  // already local). Failed or expired entries are requested again.
  if (input.decision === 'approved') await requestMediaCache(conn, input.assetIds);
  return { projectId, decision: input.decision, assetIds: input.assetIds, changed };
}

/**
 * Roadmap 104/105: the local file of an asset for the preview player: an accepted own upload
 * (103) or a ready cache entry (105, marks it as used).
 */
export async function libraryFileForAsset({ pool }: ReturnTypeOfOpenDatabase, assetId: string) {
  const result = await pool.query<{
    storage_key: string;
    mime_type: string | null;
    cached: boolean;
    format: UploadFormat | null;
  }>(
    `SELECT u.library_key AS storage_key, a.mime_type, false AS cached, u.format FROM media_uploads u
     JOIN media_assets a ON a.id = u.asset_id
     WHERE u.asset_id = $1::uuid AND u.status = 'accepted' AND u.library_key IS NOT NULL
     UNION ALL
     SELECT c.cache_key, a.mime_type, true, c.format FROM media_cache c
     JOIN media_assets a ON a.id = c.asset_id
     WHERE c.asset_id = $1::uuid AND c.status = 'ready'
     LIMIT 1`,
    [assetId],
  );
  const row = result.rows[0];
  if (!row) return null;
  // The checked format decides the type (a provider's declared type can differ).
  const mimeType = row.format ? UPLOAD_FORMATS[row.format].mimeType : row.mime_type;
  if (!mimeType) return null;
  if (row.cached) {
    await pool.query(
      `UPDATE media_cache SET last_used_at = now() WHERE asset_id = $1::uuid AND status = 'ready'`,
      [assetId],
    );
  }
  return { storageKey: row.storage_key, mimeType };
}
