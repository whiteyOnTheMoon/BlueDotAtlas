import { listProjectMediaRights } from './project-rights-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 136 (DEC-167): facts about the media of the saved scene plan for the RenderPreflight:
 * current effective project rights (106), file availability (own uploads in the library 103,
 * provider files in the media cache 105) and pixel size.
 */
export async function preflightMedia(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  assetIds: string[],
) {
  const ids = [...new Set(assetIds)];
  if (!ids.length) return [];
  const rights = new Map(
    (await listProjectMediaRights(conn, projectId)).items.map((i) => [
      i.asset.id,
      i.effective.status as string,
    ]),
  );
  const rows = await conn.pool.query<{
    id: string;
    title: string;
    kind: string;
    provider: string;
    width: number | null;
    height: number | null;
    cache_status: string | null;
    upload_ok: boolean;
  }>(
    `SELECT a.id, a.title, a.kind, a.provider, a.width, a.height, c.status AS cache_status,
       EXISTS (SELECT 1 FROM media_uploads u WHERE u.asset_id = a.id AND u.status = 'accepted'
               AND u.library_key IS NOT NULL) AS upload_ok
     FROM media_assets a LEFT JOIN media_cache c ON c.asset_id = a.id
     WHERE a.id = ANY($1::uuid[])`,
    [ids],
  );
  const byId = new Map(rows.rows.map((r) => [r.id, r]));
  return ids.map((id) => {
    const r = byId.get(id);
    if (!r)
      return {
        id,
        title: id,
        kind: 'unknown',
        rights: 'blocked',
        file: 'missing' as const,
        width: null,
        height: null,
      };
    const file: 'ready' | 'pending' | 'missing' =
      r.provider === 'own_upload'
        ? r.upload_ok
          ? 'ready'
          : 'missing'
        : r.cache_status === 'ready'
          ? 'ready'
          : r.cache_status === 'failed' || r.cache_status === 'expired'
            ? 'missing'
            : 'pending';
    return {
      id,
      title: r.title,
      kind: r.kind,
      rights: rights.get(id) ?? 'blocked',
      file,
      width: r.width === null ? null : Number(r.width),
      height: r.height === null ? null : Number(r.height),
    };
  });
}
