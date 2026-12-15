import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  registerChanges,
  SOURCE_REGISTER_VERSION,
  sortRegister,
  type RegisterSource,
} from '@bluedotatlas/core/source-register';
import { canonicalJson } from '@bluedotatlas/core/topic-snapshot';
import { ProjectNotFound } from './project-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 132 (DEC-163): the shared source register per production. The live register is the
 * set of active sources with their latest configuration revision; topic snapshots freeze it in
 * the same transaction. A later register change shows up as a difference, never inside a frozen
 * snapshot.
 */
type Executor = Pick<ReturnTypeOfOpenDatabase['db'], 'execute'>;
type Row = {
  source_id: string;
  revision: number;
  name: string;
  kind: string;
  base_url: string;
};

export const registerHash = (sources: readonly RegisterSource[]) =>
  createHash('sha256')
    .update(canonicalJson(sortRegister(sources)))
    .digest('hex');

/** Active, not deleted sources with their latest configuration revision. */
export async function liveRegister(db: Executor): Promise<RegisterSource[]> {
  const result = await db.execute<Row>(sql`
    SELECT s.id AS source_id, r.revision, s.name, s.kind::text AS kind, s.base_url
    FROM news_sources s
    JOIN LATERAL (
      SELECT revision FROM news_source_revisions WHERE source_id = s.id
      ORDER BY revision DESC LIMIT 1
    ) r ON true
    WHERE s.active AND s.deleted_at IS NULL`);
  return sortRegister(
    result.rows.map((r) => ({
      sourceId: r.source_id,
      revision: Number(r.revision),
      name: r.name,
      kind: r.kind,
      baseUrl: r.base_url,
    })),
  );
}

/** Called by insertSnapshot inside its transaction: the register as of this snapshot. */
export async function freezeRegister(tx: Executor, projectId: string, snapshotVersion: number) {
  const sources = await liveRegister(tx);
  const hash = registerHash(sources);
  await tx.execute(sql`
    INSERT INTO topic_snapshot_sources (project_id, snapshot_version, register_hash, sources)
    VALUES (${projectId}::uuid, ${snapshotVersion}, ${hash}, ${JSON.stringify(sources)}::jsonb)`);
  return { hash, sources };
}

type FrozenRow = {
  snapshot_version: number;
  register_hash: string;
  sources: RegisterSource[];
  created_at: Date | string;
};

/** Step 2 for one project: live register, the register frozen with each snapshot, changes. */
export async function getProjectSources(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const project = await conn.pool.query(
    'SELECT 1 FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
    [projectId],
  );
  if (!project.rowCount) throw new ProjectNotFound(projectId);
  const live = await liveRegister(conn.db);
  const frozen = await conn.pool.query<FrozenRow>(
    `SELECT snapshot_version, register_hash, sources, created_at FROM topic_snapshot_sources
     WHERE project_id = $1::uuid ORDER BY snapshot_version DESC`,
    [projectId],
  );
  const latestSnapshot = await conn.pool.query<{ version: number | null }>(
    'SELECT MAX(version) AS version FROM topic_snapshots WHERE project_id = $1::uuid',
    [projectId],
  );
  const snapshotVersion = latestSnapshot.rows[0]?.version ?? null;
  const latest = frozen.rows[0] ?? null;
  const current = latest && latest.snapshot_version === snapshotVersion ? latest : null;
  const hash = registerHash(live);
  return {
    version: SOURCE_REGISTER_VERSION,
    register: { hash, sources: live },
    snapshotVersion,
    // A snapshot frozen before 132 has no recorded register.
    frozen: current
      ? {
          snapshotVersion: current.snapshot_version,
          hash: current.register_hash,
          sources: current.sources,
          createdAt: new Date(current.created_at).toISOString(),
        }
      : null,
    unrecorded: snapshotVersion !== null && !current,
    changes: current ? registerChanges(current.sources, live) : [],
    history: frozen.rows.map((r) => ({
      snapshotVersion: r.snapshot_version,
      hash: r.register_hash,
      count: r.sources.length,
      createdAt: new Date(r.created_at).toISOString(),
    })),
  };
}

/** Configuration history of one source (newest first). */
export async function sourceRevisions(conn: ReturnTypeOfOpenDatabase, sourceId: string) {
  const result = await conn.pool.query<{
    revision: number;
    change: string;
    config: Record<string, unknown>;
    created_at: Date | string;
  }>(
    `SELECT revision, change, config, created_at FROM news_source_revisions
     WHERE source_id = $1::uuid ORDER BY revision DESC`,
    [sourceId],
  );
  return result.rows.map((r) => ({
    revision: r.revision,
    change: r.change,
    config: r.config,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}
