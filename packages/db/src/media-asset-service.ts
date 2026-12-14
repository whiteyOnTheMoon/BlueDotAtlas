import {
  documentationGaps,
  MediaValidationError,
  rightsGate,
  rightsOverview,
  technicalProblems,
  usageContexts,
  type AssetLicenseInput,
  type GateLicense,
  type LicenseKind,
  type MediaAssetInput,
  type MediaAssetPatch,
  type MediaKind,
  type RightsGate,
  type RightsStatus,
  type UsageContext,
} from '@bluedotatlas/core/media-assets';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 097: media assets and their append-only rights chain. The decision logic is core's
 * `rightsGate` (fail-closed); the database refuses an undocumented "cleared" record on its
 * own (CHECK) and never updates or deletes a license (trigger). The single admin is the
 * reviewer of record.
 */
export class MediaAssetNotFound extends Error {
  constructor() {
    super('Media asset not found');
    this.name = 'MediaAssetNotFound';
  }
}

/** The provider already has this asset (same provider and provider asset id). */
export class MediaAssetDuplicate extends Error {
  constructor(readonly existingId: string) {
    super('Media asset already registered');
    this.name = 'MediaAssetDuplicate';
  }
}

/** A clearance needs a known file version: the asset has no SHA-256 yet. */
export class MediaAssetNoFileHash extends Error {
  constructor() {
    super('Cannot clear an asset without a file hash');
    this.name = 'MediaAssetNoFileHash';
  }
}

export const REVIEWER = 'admin';

export type AssetLicenseDto = {
  id: string;
  revision: number;
  status: RightsStatus;
  licenseKind: LicenseKind;
  licenseName: string | null;
  licenseVersion: string | null;
  licenseUrl: string | null;
  licenseText: string | null;
  attributionRequired: boolean;
  attribution: string | null;
  conditions: string | null;
  usageContexts: UsageContext[];
  fileSha256: string | null;
  checkedAt: string | null;
  expiresAt: string | null;
  reviewer: string;
  reason: string;
  createdAt: string;
};

export type MediaAssetDto = {
  id: string;
  provider: string;
  providerAssetId: string;
  kind: MediaKind;
  title: string;
  originUrl: string;
  creator: string | null;
  mimeType: string | null;
  fileSha256: string | null;
  sizeBytes: number | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  /** Roadmap 104: provider preview (https, host checked by the adapter at import). */
  previewUrl: string | null;
  createdAt: string;
  updatedAt: string;
  /** Newest license revision (null: no documented rights status → blocked everywhere). */
  license: AssetLicenseDto | null;
  licenseRevisions: number;
  /** The rights gate for every usage context. */
  rights: Record<UsageContext, RightsGate>;
};

export type AssetRow = {
  id: string;
  provider: string;
  provider_asset_id: string;
  kind: MediaKind;
  title: string;
  origin_url: string;
  creator: string | null;
  mime_type: string | null;
  file_sha256: string | null;
  size_bytes: string | number | null;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  preview_url?: string | null;
  created_at: Date;
  updated_at: Date;
  license: AssetLicenseDto | null;
  license_revisions: number;
};

const TS = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const LICENSE_JSON = (x: string) => `jsonb_build_object(
  'id', ${x}.id, 'revision', ${x}.revision, 'status', ${x}.status,
  'licenseKind', ${x}.license_kind, 'licenseName', ${x}.license_name,
  'licenseVersion', ${x}.license_version, 'licenseUrl', ${x}.license_url,
  'licenseText', ${x}.license_text, 'attributionRequired', ${x}.attribution_required,
  'attribution', ${x}.attribution, 'conditions', ${x}.conditions,
  'usageContexts', ${x}.usage_contexts, 'fileSha256', ${x}.file_sha256,
  'checkedAt', ${TS(`${x}.checked_at`)}, 'expiresAt', ${TS(`${x}.expires_at`)},
  'reviewer', ${x}.reviewer, 'reason', ${x}.reason, 'createdAt', ${TS(`${x}.created_at`)})`;

export const ASSET_SELECT = `
  SELECT a.*, l.license, COALESCE(n.revisions, 0)::integer AS license_revisions
  FROM media_assets a
  LEFT JOIN LATERAL (
    SELECT ${LICENSE_JSON('x')} AS license FROM asset_licenses x
    WHERE x.asset_id = a.id ORDER BY x.revision DESC LIMIT 1
  ) l ON TRUE
  LEFT JOIN LATERAL (
    SELECT count(*) AS revisions FROM asset_licenses y WHERE y.asset_id = a.id
  ) n ON TRUE`;

const gateLicense = (l: AssetLicenseDto | null): GateLicense | null => l;

export function toMediaAssetDto(r: AssetRow, now: Date): MediaAssetDto {
  return {
    id: r.id,
    provider: r.provider,
    providerAssetId: r.provider_asset_id,
    kind: r.kind,
    title: r.title,
    originUrl: r.origin_url,
    creator: r.creator,
    mimeType: r.mime_type,
    fileSha256: r.file_sha256,
    sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
    durationMs: r.duration_ms,
    width: r.width,
    height: r.height,
    previewUrl: r.preview_url ?? null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    license: r.license,
    licenseRevisions: r.license_revisions,
    rights: rightsOverview({ fileSha256: r.file_sha256 }, gateLicense(r.license), now),
  };
}

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };

async function load(db: Queryable, id: string, now = new Date()) {
  const result = await db.query<AssetRow>(`${ASSET_SELECT} WHERE a.id = $1::uuid`, [id]);
  return result.rows[0] ? toMediaAssetDto(result.rows[0], now) : null;
}

export async function getMediaAsset({ pool }: ReturnTypeOfOpenDatabase, id: string) {
  return load(pool, id);
}

export async function getAssetLicenses({ pool }: ReturnTypeOfOpenDatabase, id: string) {
  const exists = await pool.query('SELECT 1 FROM media_assets WHERE id = $1::uuid', [id]);
  if (!exists.rowCount) throw new MediaAssetNotFound();
  const result = await pool.query<{ license: AssetLicenseDto }>(
    `SELECT ${LICENSE_JSON('x')} AS license FROM asset_licenses x
     WHERE x.asset_id = $1::uuid ORDER BY x.revision DESC`,
    [id],
  );
  return { assetId: id, licenses: result.rows.map((r) => r.license) };
}

export type MediaAssetQuery = {
  kind?: MediaKind;
  provider?: string;
  /** Only assets usable in this context (rights gate passes). */
  usableFor?: UsageContext;
};

/** Newest first, at most 200; `usableFor` filters on the rights gate. */
export async function listMediaAssets(
  { pool }: ReturnTypeOfOpenDatabase,
  query: MediaAssetQuery = {},
) {
  const result = await pool.query<AssetRow>(
    `${ASSET_SELECT}
     WHERE ($1::bda_media_kind IS NULL OR a.kind = $1::bda_media_kind)
       AND ($2::text IS NULL OR a.provider = $2::text)
     ORDER BY a.created_at DESC, a.id
     LIMIT 200`,
    [query.kind ?? null, query.provider ?? null],
  );
  const now = new Date();
  const assets = result.rows.map((r) => toMediaAssetDto(r, now));
  const filtered = query.usableFor
    ? assets.filter((a) => a.rights[query.usableFor!].usable)
    : assets;
  return {
    assets: filtered,
    counts: {
      total: assets.length,
      usable: Object.fromEntries(
        usageContexts.map((c) => [c, assets.filter((a) => a.rights[c].usable).length]),
      ) as Record<UsageContext, number>,
      undocumented: assets.filter((a) => a.license === null).length,
    },
  };
}

function isUnique(error: unknown, constraint: string) {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === '23505' &&
    String((error as { constraint?: string }).constraint ?? '').includes(constraint)
  );
}

/**
 * Registers an asset. It has no license yet, so it is blocked in every context. `previewUrl`
 * (104) is the provider's preview rendition, already host-checked by the adapter.
 */
export async function createMediaAsset(
  conn: ReturnTypeOfOpenDatabase,
  input: MediaAssetInput,
  previewUrl: string | null = null,
) {
  if (previewUrl !== null && (!/^https:\/\//.test(previewUrl) || previewUrl.length > 2048))
    throw new MediaValidationError(['previewUrl']);
  try {
    const inserted = await conn.pool.query<{ id: string }>(
      `INSERT INTO media_assets (provider, provider_asset_id, kind, title, origin_url, creator,
         mime_type, file_sha256, size_bytes, duration_ms, width, height, preview_url)
       VALUES ($1, $2, $3::bda_media_kind, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id`,
      [
        input.provider,
        input.providerAssetId,
        input.kind,
        input.title,
        input.originUrl,
        input.creator,
        input.mimeType,
        input.fileSha256,
        input.sizeBytes,
        input.durationMs,
        input.width,
        input.height,
        previewUrl,
      ],
    );
    return (await load(conn.pool, inserted.rows[0]!.id))!;
  } catch (error) {
    if (isUnique(error, 'media_assets_provider_unique')) {
      const existing = await conn.pool.query<{ id: string }>(
        'SELECT id FROM media_assets WHERE provider = $1 AND provider_asset_id = $2',
        [input.provider, input.providerAssetId],
      );
      throw new MediaAssetDuplicate(existing.rows[0]!.id);
    }
    throw error;
  }
}

async function inTransaction<T>(
  { pool }: ReturnTypeOfOpenDatabase,
  work: (client: Queryable) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function lockAsset(db: Queryable, id: string) {
  const locked = await db.query('SELECT id FROM media_assets WHERE id = $1::uuid FOR UPDATE', [id]);
  if (!locked.rowCount) throw new MediaAssetNotFound();
  return (await load(db, id))!;
}

const COLUMNS: Record<keyof MediaAssetPatch, string> = {
  title: 'title',
  creator: 'creator',
  mimeType: 'mime_type',
  fileSha256: 'file_sha256',
  sizeBytes: 'size_bytes',
  durationMs: 'duration_ms',
  width: 'width',
  height: 'height',
};

/**
 * Technical metadata only (provider, id, origin and kind identify the asset and stay fixed).
 * A new SHA-256 is a new file version: clearances recorded for the old file stop applying.
 */
export async function updateMediaAsset(
  conn: ReturnTypeOfOpenDatabase,
  id: string,
  patch: MediaAssetPatch,
) {
  return inTransaction(conn, async (db) => {
    const current = await lockAsset(db, id);
    const pick = <K extends 'mimeType' | 'durationMs' | 'width' | 'height'>(k: K) =>
      patch[k] !== undefined ? patch[k] : current[k];
    const problems = technicalProblems({
      kind: current.kind,
      mimeType: pick('mimeType'),
      durationMs: pick('durationMs'),
      width: pick('width'),
      height: pick('height'),
    });
    if (problems.length) throw new MediaValidationError(problems.map((p) => p.path[0]!));
    const keys = Object.keys(patch) as (keyof MediaAssetPatch)[];
    await db.query(
      `UPDATE media_assets SET ${keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`).join(', ')},
         updated_at = now() WHERE id = $1::uuid`,
      [id, ...keys.map((k) => patch[k] ?? null)],
    );
    return (await load(db, id))!;
  });
}

/**
 * Records a rights decision as the next revision. A clearance covers the asset's current
 * file (SHA-256); without one it is refused. The previous revisions stay unchanged.
 */
export async function recordAssetLicense(
  conn: ReturnTypeOfOpenDatabase,
  id: string,
  input: AssetLicenseInput,
) {
  const gaps = documentationGaps(input);
  if (gaps.length) throw new MediaValidationError(gaps);
  return inTransaction(conn, async (db) => {
    const asset = await lockAsset(db, id);
    if (input.status === 'cleared' && !asset.fileSha256) throw new MediaAssetNoFileHash();
    const revision = asset.licenseRevisions + 1;
    await db.query(
      `INSERT INTO asset_licenses (asset_id, revision, status, license_kind, license_name,
         license_version, license_url, license_text, attribution_required, attribution,
         conditions, usage_contexts, file_sha256, checked_at, expires_at, reviewer, reason)
       VALUES ($1::uuid, $2, $3::bda_artifact_rights, $4, $5, $6, $7, $8, $9, $10, $11,
         $12::jsonb, $13, $14::timestamptz, $15::timestamptz, $16, $17)`,
      [
        id,
        revision,
        input.status,
        input.licenseKind,
        input.licenseName,
        input.licenseVersion,
        input.licenseUrl,
        input.licenseText,
        input.attributionRequired,
        input.attribution,
        input.conditions,
        JSON.stringify(input.usageContexts),
        asset.fileSha256,
        input.checkedAt,
        input.expiresAt,
        REVIEWER,
        input.reason,
      ],
    );
    return (await load(db, id))!;
  });
}

/** Convenience for renderers and later steps: may this asset be used here? */
export async function assetRightsGate(
  conn: ReturnTypeOfOpenDatabase,
  id: string,
  context: UsageContext,
): Promise<RightsGate> {
  const asset = await getMediaAsset(conn, id);
  if (!asset) throw new MediaAssetNotFound();
  return rightsGate({ fileSha256: asset.fileSha256 }, gateLicense(asset.license), context);
}

/** Roadmap 099: which provider items are already in the library (id and film rights). */
export async function findLibraryAssets(
  { pool }: ReturnTypeOfOpenDatabase,
  items: { provider: string; providerAssetId: string }[],
) {
  if (!items.length) return new Map<string, { id: string; rightsStatus: RightsStatus }>();
  const result = await pool.query<AssetRow>(
    `${ASSET_SELECT} WHERE (a.provider, a.provider_asset_id) IN (
       SELECT * FROM unnest($1::text[], $2::text[]))`,
    [items.map((i) => i.provider), items.map((i) => i.providerAssetId)],
  );
  const now = new Date();
  return new Map(
    result.rows.map((r) => {
      const a = toMediaAssetDto(r, now);
      return [
        a.provider + '\u0000' + a.providerAssetId,
        { id: a.id, rightsStatus: a.rights.film.status },
      ] as const;
    }),
  );
}
