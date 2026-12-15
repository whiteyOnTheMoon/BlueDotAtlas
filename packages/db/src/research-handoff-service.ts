import { createHash } from 'node:crypto';
import {
  BINDING_TEXT,
  bindingState,
  researchHandoff,
  RESEARCH_HANDOFF_VERSION,
} from '@bluedotatlas/core/research-handoff';
import { canonicalJson, type TopicSnapshotContent } from '@bluedotatlas/core/topic-snapshot';
import { getProjectBrief } from './project-brief-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 133: what step 3 hands to the script. Built from the latest snapshot (095) of the
 * project, its frozen source register (132) and the project brief (131): the facts the
 * outline and script may use, the excluded claims with their reason, and whether the outline
 * and script are built on that snapshot. Read only; nothing here changes the project.
 */
type SnapshotRow = {
  version: number;
  topic_key: string;
  content: TopicSnapshotContent;
  content_hash: string;
  created_at: Date | string;
};

async function basedOn(conn: ReturnTypeOfOpenDatabase, projectId: string, table: string) {
  // `table` is one of two fixed names below, never user input.
  const r = await conn.pool.query<{
    version: number;
    snapshot_version: number;
    topic_key: string | null;
  }>(
    `SELECT d.version, d.snapshot_version, s.topic_key FROM ${table} d
     LEFT JOIN topic_snapshots s ON s.project_id = d.project_id AND s.version = d.snapshot_version
     WHERE d.project_id = $1::uuid ORDER BY d.version DESC LIMIT 1`,
    [projectId],
  );
  const row = r.rows[0];
  return row
    ? {
        version: Number(row.version),
        snapshotVersion: Number(row.snapshot_version),
        topicKey: row.topic_key,
      }
    : null;
}

export async function getResearchHandoff(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const brief = await getProjectBrief(conn, projectId); // throws ProjectNotFound
  const project = await conn.pool.query<{ topic_key: string | null }>(
    'SELECT topic_key FROM video_projects WHERE id = $1::uuid',
    [projectId],
  );
  const snap = await conn.pool.query<SnapshotRow>(
    `SELECT version, topic_key, content, content_hash, created_at FROM topic_snapshots
     WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
    [projectId],
  );
  const s = snap.rows[0] ?? null;
  const projectBrief = {
    revision: brief.revision,
    language: brief.language,
    targetMinutes: brief.targetMinutes,
    note: brief.note,
  };
  const outline = await basedOn(conn, projectId, 'script_outlines');
  const script = await basedOn(conn, projectId, 'script_versions');
  const latest = s ? { version: Number(s.version), topicKey: s.topic_key } : null;
  const binding = (b: typeof outline) => {
    const state = bindingState(b, latest);
    return {
      state,
      text: BINDING_TEXT[state],
      version: b?.version ?? null,
      snapshotVersion: b?.snapshotVersion ?? null,
    };
  };
  if (!s) {
    return {
      version: RESEARCH_HANDOFF_VERSION,
      projectId,
      topicKey: project.rows[0]?.topic_key ?? null,
      selected: false as const,
      snapshot: null,
      register: null,
      projectBrief,
      handoff: null,
      handoffHash: null,
      binding: { outline: binding(outline), script: binding(script) },
    };
  }
  const reg = await conn.pool.query<{ register_hash: string; sources: unknown[] }>(
    `SELECT register_hash, sources FROM topic_snapshot_sources
     WHERE project_id = $1::uuid AND snapshot_version = $2`,
    [projectId, s.version],
  );
  const register = reg.rows[0]
    ? { hash: reg.rows[0].register_hash, sources: reg.rows[0].sources.length }
    : null;
  const handoff = researchHandoff(s.content);
  const handoffHash = createHash('sha256')
    .update(
      canonicalJson({
        snapshotHash: s.content_hash,
        registerHash: register?.hash ?? null,
        projectBrief,
        facts: handoff.facts.map((f) => f.claimId),
      }),
    )
    .digest('hex');
  return {
    version: RESEARCH_HANDOFF_VERSION,
    projectId,
    topicKey: project.rows[0]?.topic_key ?? null,
    selected: true as const,
    snapshot: {
      version: Number(s.version),
      topicKey: s.topic_key,
      contentHash: s.content_hash,
      createdAt: new Date(s.created_at).toISOString(),
    },
    register,
    projectBrief,
    handoff,
    handoffHash,
    binding: { outline: binding(outline), script: binding(script) },
  };
}

export type ResearchHandoffDto = Awaited<ReturnType<typeof getResearchHandoff>>;
