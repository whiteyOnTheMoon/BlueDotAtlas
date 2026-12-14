import {
  effectiveProjectRights,
  mediaRightsSummary,
  PROJECT_RIGHTS_VERSION,
  type EffectiveProjectRights,
  type ProjectRightsInput,
  type ProjectRightsSnapshot,
  type ProjectRightsStatus,
} from '@bluedotatlas/core/project-rights';
import {
  ASSET_SELECT,
  MediaAssetNotFound,
  toMediaAssetDto,
  type AssetRow,
  type MediaAssetDto,
} from './media-asset-service.js';
import { ProjectMediaLocked } from './project-media-service.js';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 106 (DEC-156): rights per project. Every asset approved for a project (104) needs a
 * project confirmation (append-only revisions) on top of its rights chain (097). Approval is
 * only possible while the film gate passes, and it snapshots the license record, the file
 * version and the credit line. A later license or file change makes it pending again. The
 * render uses only assets whose effective status is approved.
 */
export class ProjectRightsNotApprovable extends Error {
  constructor(readonly reasons: string[]) {
    super('The rights of this file do not allow its use in a film');
    this.name = 'ProjectRightsNotApprovable';
  }
}

export class ProjectMediaNotApproved extends Error {
  constructor() {
    super('The file is not approved for this project');
    this.name = 'ProjectMediaNotApproved';
  }
}

const REVIEWER = 'admin';

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };

type RightsRow = {
  revision: number;
  status: ProjectRightsStatus;
  reason: string;
  license_id: string | null;
  file_sha256: string | null;
  credit_required: boolean;
  credit: string | null;
  snapshot: Record<string, unknown>;
  reviewer: string;
  created_at: Date;
};

export type ProjectRightsRecordDto = {
  revision: number;
  status: ProjectRightsStatus;
  reason: string;
  licenseId: string | null;
  fileSha256: string | null;
  creditRequired: boolean;
  credit: string | null;
  snapshot: Record<string, unknown>;
  reviewer: string;
  createdAt: string;
};

const toRecord = (r: RightsRow): ProjectRightsRecordDto => ({
  revision: r.revision,
  status: r.status,
  reason: r.reason,
  licenseId: r.license_id,
  fileSha256: r.file_sha256,
  creditRequired: r.credit_required,
  credit: r.credit,
  snapshot: r.snapshot,
  reviewer: r.reviewer,
  createdAt: new Date(r.created_at).toISOString(),
});

export type ProjectRightsItemDto = {
  asset: MediaAssetDto;
  effective: EffectiveProjectRights;
  latest: ProjectRightsRecordDto | null;
};

async function projectStatus(db: Queryable, id: string, lock = false) {
  const result = await db.query<{ status: string }>(
    `SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0].status;
}

const RIGHTS_COLUMNS = `revision, status, reason, license_id, file_sha256, credit_required,
  credit, snapshot, reviewer, created_at`;

function evaluate(asset: MediaAssetDto, latest: ProjectRightsRecordDto | null) {
  const snapshot: ProjectRightsSnapshot | null = latest
    ? {
        status: latest.status,
        licenseId: latest.licenseId,
        fileSha256: latest.fileSha256,
        credit: latest.credit,
        creditRequired: latest.creditRequired,
      }
    : null;
  return effectiveProjectRights({
    filmGate: asset.rights.film,
    license: asset.license
      ? {
          id: asset.license.id,
          attributionRequired: asset.license.attributionRequired,
          attribution: asset.license.attribution,
        }
      : null,
    fileSha256: asset.fileSha256,
    snapshot,
  });
}

/** The project's approved media with their effective project rights (newest asset first). */
async function loadItems(db: Queryable, projectId: string, assetId: string | null = null) {
  const result = await db.query<AssetRow & { latest: RightsRow | null }>(
    `SELECT a.*, (SELECT to_jsonb(r) FROM (
         SELECT ${RIGHTS_COLUMNS} FROM project_media_rights x
         WHERE x.project_id = $1::uuid AND x.asset_id = a.id
         ORDER BY x.revision DESC LIMIT 1) r) AS latest
     FROM project_media pm JOIN (${ASSET_SELECT}) a ON a.id = pm.asset_id
     WHERE pm.project_id = $1::uuid AND pm.decision = 'approved'
       AND ($2::uuid IS NULL OR a.id = $2::uuid)
     ORDER BY a.created_at DESC, a.id`,
    [projectId, assetId],
  );
  const now = new Date();
  return result.rows.map((r): ProjectRightsItemDto => {
    const asset = toMediaAssetDto(r, now);
    const latest = r.latest ? toRecord(r.latest) : null;
    return { asset, latest, effective: evaluate(asset, latest) };
  });
}

/** Rights of all media approved for the project, with the render summary. */
export async function listProjectMediaRights(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const status = await projectStatus(conn.pool, projectId);
  const items = await loadItems(conn.pool, projectId);
  return {
    projectId,
    version: PROJECT_RIGHTS_VERSION,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(status),
    items,
    summary: mediaRightsSummary(items.map((i) => i.effective)),
  };
}

/** All project confirmations of one asset, newest first. */
export async function projectMediaRightsHistory(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  assetId: string,
) {
  await projectStatus(conn.pool, projectId);
  const [item] = await loadItems(conn.pool, projectId, assetId);
  if (!item) throw new ProjectMediaNotApproved();
  const history = await conn.pool.query<RightsRow>(
    `SELECT ${RIGHTS_COLUMNS} FROM project_media_rights
     WHERE project_id = $1::uuid AND asset_id = $2::uuid ORDER BY revision DESC`,
    [projectId, assetId],
  );
  return { projectId, assetId, item, history: history.rows.map(toRecord) };
}

/**
 * Records the next project confirmation of an asset. `approved` needs a passing film gate on
 * the current license record and file; it snapshots both and the credit line.
 */
export async function recordProjectMediaRights(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  assetId: string,
  input: ProjectRightsInput,
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const status = await projectStatus(client, projectId, true);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(status))
      throw new ProjectMediaLocked();
    const exists = await client.query('SELECT 1 FROM media_assets WHERE id = $1::uuid FOR SHARE', [
      assetId,
    ]);
    if (!exists.rowCount) throw new MediaAssetNotFound();
    const [item] = await loadItems(client, projectId, assetId);
    if (!item) throw new ProjectMediaNotApproved();
    const { asset } = item;
    const gate = asset.rights.film;
    if (input.status === 'approved' && !gate.usable)
      throw new ProjectRightsNotApprovable(gate.reasons);
    const license = asset.license;
    const creditRequired = license?.attributionRequired ?? false;
    const credit = license?.attribution ?? null;
    const next = await client.query<{ revision: number }>(
      `SELECT COALESCE(max(revision), 0)::integer + 1 AS revision FROM project_media_rights
       WHERE project_id = $1::uuid AND asset_id = $2::uuid`,
      [projectId, assetId],
    );
    const revision = next.rows[0]!.revision;
    const snapshot = {
      version: PROJECT_RIGHTS_VERSION,
      filmGate: { status: gate.status, usable: gate.usable, reasons: gate.reasons },
      license: license
        ? {
            id: license.id,
            revision: license.revision,
            status: license.status,
            licenseKind: license.licenseKind,
            licenseName: license.licenseName,
            licenseVersion: license.licenseVersion,
            licenseUrl: license.licenseUrl,
            usageContexts: license.usageContexts,
            expiresAt: license.expiresAt,
          }
        : null,
      asset: {
        provider: asset.provider,
        providerAssetId: asset.providerAssetId,
        title: asset.title,
        creator: asset.creator,
        originUrl: asset.originUrl,
      },
    };
    await client.query(
      `INSERT INTO project_media_rights (project_id, asset_id, revision, status, reason,
         license_id, file_sha256, credit_required, credit, snapshot, reviewer)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7, $8, $9, $10::jsonb, $11)`,
      [
        projectId,
        assetId,
        revision,
        input.status,
        input.reason,
        license?.id ?? null,
        asset.fileSha256,
        creditRequired,
        credit,
        JSON.stringify(snapshot),
        REVIEWER,
      ],
    );
    await client.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.media_rights', $2::jsonb)`,
      [
        projectId,
        JSON.stringify({
          assetId,
          revision,
          status: input.status,
          reason: input.reason,
          licenseId: license?.id ?? null,
          fileSha256: asset.fileSha256,
        }),
      ],
    );
    const [updated] = await loadItems(client, projectId, assetId);
    await client.query('COMMIT');
    return updated!;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * For the render (and the studio checklist): the project's media split into usable assets
 * (effective status approved, with their credit) and excluded ones with reasons.
 */
export async function renderableProjectMedia(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  await projectStatus(conn.pool, projectId);
  const items = await loadItems(conn.pool, projectId);
  return {
    projectId,
    usable: items
      .filter((i) => i.effective.status === 'approved')
      .map((i) => ({ assetId: i.asset.id, credit: i.effective.credit })),
    excluded: items
      .filter((i) => i.effective.status !== 'approved')
      .map((i) => ({
        assetId: i.asset.id,
        status: i.effective.status,
        reasons: i.effective.reasons,
      })),
    summary: mediaRightsSummary(items.map((i) => i.effective)),
  };
}

/** Counts for the studio readiness (render blockers). */
export async function projectMediaRightsCounts(db: Queryable, projectId: string) {
  const items = await loadItems(db, projectId);
  const summary = mediaRightsSummary(items.map((i) => i.effective));
  return { pending: summary.pending, blocked: summary.blocked };
}
