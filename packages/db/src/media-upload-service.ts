// Roadmap 103 (DEC-153): own uploads – quarantine records, the worker's lease, and the final
// decision. The rows are the audit record (final states are immutable, no deletion; uploads
// belong to no project, so they are not in the per-project audit_events). Accepting registers the checked file as a media asset (provider `own_upload`)
// with an UNREVIEWED license revision: an own upload is not automatically cleared either.
import {
  OWN_UPLOAD_PROVIDER,
  ownUploadOrigin,
  titleFromName,
  type ProbeVerdict,
  type UploadFormat,
  type UploadProblem,
} from '@bluedotatlas/core/media-upload';
import { parseAssetLicenseInput, parseMediaAssetInput } from '@bluedotatlas/core/media-assets';
import type { openDatabase } from './client.js';
import {
  createMediaAsset,
  MediaAssetDuplicate,
  recordAssetLicense,
} from './media-asset-service.js';

type Conn = ReturnType<typeof openDatabase>;

export type MediaUploadDto = {
  id: string;
  status: 'quarantined' | 'accepted' | 'rejected';
  displayName: string;
  declaredMime: string;
  format: UploadFormat;
  sizeBytes: number;
  sha256: string;
  libraryKey: string | null;
  assetId: string | null;
  problems: UploadProblem[];
  probe: Omit<ProbeVerdict, 'problems'> | null;
  attempts: number;
  uploadedAt: string;
  processedAt: string | null;
};

const SELECT = `SELECT id, status, display_name, declared_mime, format, size_bytes, sha256,
  library_key, asset_id, problems, probe, attempts, uploaded_at, processed_at FROM media_uploads`;

type Row = {
  id: string;
  status: MediaUploadDto['status'];
  display_name: string;
  declared_mime: string;
  format: UploadFormat;
  size_bytes: string | number;
  sha256: string;
  library_key: string | null;
  asset_id: string | null;
  problems: UploadProblem[];
  probe: MediaUploadDto['probe'];
  attempts: number;
  uploaded_at: Date;
  processed_at: Date | null;
};

const dto = (r: Row): MediaUploadDto => ({
  id: r.id,
  status: r.status,
  displayName: r.display_name,
  declaredMime: r.declared_mime,
  format: r.format,
  sizeBytes: Number(r.size_bytes),
  sha256: r.sha256,
  libraryKey: r.library_key,
  assetId: r.asset_id,
  problems: r.problems,
  probe: r.probe,
  attempts: r.attempts,
  uploadedAt: r.uploaded_at.toISOString(),
  processedAt: r.processed_at?.toISOString() ?? null,
});

export const quarantineKeyFor = (id: string) => `temp/quarantine/${id}.bin`;

/** Bytes held by own uploads that are not rejected (quota, DEC-153). */
export async function mediaUploadUsage({ pool }: Conn): Promise<number> {
  const r = await pool.query<{ bytes: string }>(
    `SELECT coalesce(sum(size_bytes), 0)::text AS bytes FROM media_uploads WHERE status <> 'rejected'`,
  );
  return Number(r.rows[0]!.bytes);
}

export async function recordQuarantinedUpload(
  { pool }: Conn,
  input: {
    id: string;
    displayName: string;
    declaredMime: string;
    format: UploadFormat;
    sizeBytes: number;
    sha256: string;
  },
): Promise<MediaUploadDto> {
  const r = await pool.query<Row>(
    `INSERT INTO media_uploads (id, display_name, declared_mime, format, size_bytes, sha256, quarantine_key)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
     RETURNING id, status, display_name, declared_mime, format, size_bytes, sha256, library_key,
       asset_id, problems, probe, attempts, uploaded_at, processed_at`,
    [
      input.id,
      input.displayName,
      input.declaredMime.slice(0, 100),
      input.format,
      input.sizeBytes,
      input.sha256,
      quarantineKeyFor(input.id),
    ],
  );
  return dto(r.rows[0]!);
}

export async function listMediaUploads({ pool }: Conn, limit = 50): Promise<MediaUploadDto[]> {
  const r = await pool.query<Row>(`${SELECT} ORDER BY uploaded_at DESC, id LIMIT $1`, [
    Math.min(Math.max(limit, 1), 200),
  ]);
  return r.rows.map(dto);
}

export async function getMediaUpload({ pool }: Conn, id: string): Promise<MediaUploadDto | null> {
  const r = await pool.query<Row>(`${SELECT} WHERE id = $1::uuid`, [id]);
  return r.rows[0] ? dto(r.rows[0]) : null;
}

/**
 * Claims the oldest quarantined upload for the worker (lease, so a crashed worker's upload is
 * retried; after 3 attempts it is rejected as `probe_failed`).
 */
export async function claimQuarantinedUpload(
  { pool }: Conn,
  worker: string,
  leaseSeconds = 600,
): Promise<MediaUploadDto | null> {
  const r = await pool.query<Row>(
    `UPDATE media_uploads SET locked_until = now() + make_interval(secs => $2),
       locked_by = $1, attempts = attempts + 1
     WHERE id = (
       SELECT id FROM media_uploads
       WHERE status = 'quarantined' AND (locked_until IS NULL OR locked_until < now())
       ORDER BY uploaded_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING id, status, display_name, declared_mime, format, size_bytes, sha256, library_key,
       asset_id, problems, probe, attempts, uploaded_at, processed_at`,
    [worker.slice(0, 80), leaseSeconds],
  );
  return r.rows[0] ? dto(r.rows[0]) : null;
}

/** Another library asset with the same bytes (any provider), or null. */
export async function assetWithSha({ pool }: Conn, sha256: string): Promise<string | null> {
  const r = await pool.query<{ id: string }>(
    'SELECT id FROM media_assets WHERE file_sha256 = $1 ORDER BY created_at LIMIT 1',
    [sha256],
  );
  return r.rows[0]?.id ?? null;
}

export async function rejectMediaUpload(
  { pool }: Conn,
  id: string,
  worker: string,
  problems: UploadProblem[],
  probe: ProbeVerdict | null,
): Promise<MediaUploadDto | null> {
  const r = await pool.query<Row>(
    `UPDATE media_uploads SET status = 'rejected', problems = $3::jsonb, probe = $4::jsonb,
       processed_at = now(), locked_until = NULL
     WHERE id = $1::uuid AND status = 'quarantined' AND locked_by = $2
     RETURNING id, status, display_name, declared_mime, format, size_bytes, sha256, library_key,
       asset_id, problems, probe, attempts, uploaded_at, processed_at`,
    [
      id,
      worker.slice(0, 80),
      JSON.stringify([...new Set(problems)]),
      probe ? JSON.stringify(stripProblems(probe)) : null,
    ],
  );
  return r.rows[0] ? dto(r.rows[0]) : null;
}

const stripProblems = (verdict: ProbeVerdict) => {
  const rest: Partial<ProbeVerdict> = { ...verdict };
  delete rest.problems;
  return rest;
};

/**
 * The checked file is in the library: register it (own upload, rights unreviewed) and close
 * the upload. Idempotent per upload id (a retried worker reuses the asset it created).
 */
export async function acceptMediaUpload(
  conn: Conn,
  upload: MediaUploadDto,
  worker: string,
  file: { libraryKey: string; sha256: string; sizeBytes: number },
  probe: ProbeVerdict,
): Promise<MediaUploadDto | null> {
  let assetId: string;
  try {
    const asset = await createMediaAsset(
      conn,
      parseMediaAssetInput({
        provider: OWN_UPLOAD_PROVIDER,
        providerAssetId: upload.id,
        kind: probe.kind,
        title: titleFromName(upload.displayName),
        originUrl: ownUploadOrigin(upload.id),
        creator: null,
        mimeType: probe.mimeType,
        fileSha256: file.sha256,
        sizeBytes: file.sizeBytes,
        durationMs: probe.durationMs,
        width: probe.width,
        height: probe.height,
      }),
    );
    assetId = asset.id;
    await recordAssetLicense(
      conn,
      assetId,
      parseAssetLicenseInput({
        status: 'unreviewed',
        licenseKind: 'unknown',
        licenseName: null,
        licenseVersion: null,
        licenseUrl: null,
        licenseText: null,
        attributionRequired: false,
        attribution: null,
        conditions: null,
        usageContexts: [],
        checkedAt: null,
        expiresAt: null,
        reason:
          'Own upload: technically checked (format, streams, decode). Rights not documented yet: record who made it and under which terms before any clearance.',
      }),
    );
  } catch (error) {
    if (!(error instanceof MediaAssetDuplicate)) throw error;
    assetId = error.existingId;
  }
  const r = await conn.pool.query<Row>(
    `UPDATE media_uploads SET status = 'accepted', library_key = $3, asset_id = $4::uuid,
       probe = $5::jsonb, problems = '[]'::jsonb, processed_at = now(), locked_until = NULL
     WHERE id = $1::uuid AND status = 'quarantined' AND locked_by = $2
     RETURNING id, status, display_name, declared_mime, format, size_bytes, sha256, library_key,
       asset_id, problems, probe, attempts, uploaded_at, processed_at`,
    [
      upload.id,
      worker.slice(0, 80),
      file.libraryKey,
      assetId,
      JSON.stringify(stripProblems(probe)),
    ],
  );
  return r.rows[0] ? dto(r.rows[0]) : null;
}

/** Quarantine files that may be removed: processed uploads only (for temp cleanup, 028). */
export async function quarantineKeyInUse({ pool }: Conn, key: string): Promise<boolean> {
  const r = await pool.query(
    `SELECT 1 FROM media_uploads WHERE quarantine_key = $1 AND status = 'quarantined'`,
    [key],
  );
  return (r.rowCount ?? 0) > 0;
}
