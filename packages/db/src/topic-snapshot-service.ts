import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { buildResearchBrief, type ResearchBrief } from '@bluedotatlas/core/research-brief';
import {
  canonicalJson,
  diffSnapshot,
  snapshotContent,
  type TopicSnapshotContent,
} from '@bluedotatlas/core/topic-snapshot';
import { listClaims } from './claim-service.js';
import { ProjectNotFound } from './project-service.js';
import {
  ProjectTopicLocked,
  TOPIC_LOCKED_STATUSES,
  TopicNotFound,
} from './project-topic-service.js';
import { auditEvents, topicSnapshots } from './schema.js';
import { freezeRegister } from './source-register-service.js';
import { getTopicClusterByKey, type TopicClusterDto } from './topic-cluster-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 095: versioned, append-only topic snapshots per project. Selecting a topic (094)
 * freezes version 1; the live topic is compared against the latest snapshot and the
 * differences are reported, never written into it. "Accept updates" freezes the next version.
 */
export class NoProjectTopic extends Error {
  constructor() {
    super('The project has no topic selected');
    this.name = 'NoProjectTopic';
  }
}

export type LiveTopicState = {
  topic: TopicClusterDto;
  brief: ResearchBrief;
  content: TopicSnapshotContent;
  hash: string;
};

const hashOf = (content: TopicSnapshotContent) =>
  createHash('sha256').update(canonicalJson(content)).digest('hex');

/** The topic as it is now, with its brief (093) and the content a snapshot would freeze. */
export async function liveTopicState(
  conn: ReturnTypeOfOpenDatabase,
  topicKey: string,
  topicDto?: TopicClusterDto | null,
): Promise<LiveTopicState | null> {
  const topic = topicDto ?? (await getTopicClusterByKey(conn, topicKey));
  if (!topic) return null;
  const { claims, dataStand } = await listClaims(conn, { topicKey: topic.key });
  const brief = buildResearchBrief({ topic, claims, dataStand });
  const content = snapshotContent({ topic, claims, brief });
  return { topic, brief, content, hash: hashOf(content) };
}

export type SnapshotSummary = {
  version: number;
  reason: 'selected' | 'accepted_updates';
  contentHash: string;
  createdAt: string;
};

export type TopicSnapshotDto = SnapshotSummary & {
  projectId: string;
  topicKey: string;
  content: TopicSnapshotContent;
};

type Row = {
  project_id: string;
  version: number;
  topic_key: string;
  reason: 'selected' | 'accepted_updates';
  content: TopicSnapshotContent;
  content_hash: string;
  created_at: Date | string;
};

const toDto = (r: Row): TopicSnapshotDto => ({
  projectId: r.project_id,
  version: r.version,
  topicKey: r.topic_key,
  reason: r.reason,
  contentHash: r.content_hash,
  createdAt: new Date(r.created_at).toISOString(),
  content: r.content,
});

type Tx = Parameters<Parameters<ReturnTypeOfOpenDatabase['db']['transaction']>[0]>[0];

/** Inserts the next snapshot version inside the caller's transaction (project row locked). */
export async function insertSnapshot(
  tx: Tx,
  projectId: string,
  state: LiveTopicState,
  reason: 'selected' | 'accepted_updates',
) {
  const next = await tx.execute<{ version: number }>(
    sql`SELECT COALESCE(MAX(version), 0) + 1 AS version FROM topic_snapshots WHERE project_id = ${projectId}::uuid`,
  );
  const version = Number(next.rows[0]!.version);
  await tx.insert(topicSnapshots).values({
    projectId,
    version,
    topicKey: state.topic.key,
    reason,
    content: state.content as unknown as Record<string, unknown>,
    contentHash: state.hash,
  });
  // Roadmap 132: the active source register is frozen with the snapshot.
  const register = await freezeRegister(tx, projectId, version);
  await tx.insert(auditEvents).values({
    projectId,
    targetKind: 'project',
    targetId: projectId,
    eventType: 'project.topic_snapshot',
    details: {
      version,
      reason,
      topicKey: state.topic.key,
      contentHash: state.hash,
      registerHash: register.hash,
      sources: register.sources.length,
    },
  });
  return version;
}

async function snapshotRows(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const result = await conn.pool.query<Row>(
    `SELECT project_id, version, topic_key, reason, content, content_hash, created_at
     FROM topic_snapshots WHERE project_id = $1::uuid ORDER BY version DESC`,
    [projectId],
  );
  return result.rows;
}

async function projectRow(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const result = await conn.pool.query<{ status: string; topic_key: string | null }>(
    'SELECT status, topic_key FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
    [projectId],
  );
  if (!result.rows[0]) throw new ProjectNotFound(projectId);
  return result.rows[0];
}

/** Latest snapshot, all versions, and what changed in the live topic since then. */
export async function getTopicSnapshots(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const project = await projectRow(conn, projectId);
  const rows = await snapshotRows(conn, projectId);
  const latest = rows[0] ? toDto(rows[0]) : null;
  const versions: SnapshotSummary[] = rows.map((r) => {
    const d = toDto(r);
    return {
      version: d.version,
      reason: d.reason,
      contentHash: d.contentHash,
      createdAt: d.createdAt,
    };
  });
  let updates: ReturnType<typeof diffSnapshot> | null = null;
  // Changes are only meaningful against a snapshot of the topic that is selected now.
  if (latest && project.topic_key === latest.topicKey) {
    const live = await liveTopicState(conn, latest.topicKey);
    updates =
      live && live.hash === latest.contentHash
        ? { changed: false, changes: [] }
        : diffSnapshot(latest.content, live?.content ?? null);
  }
  return {
    projectId,
    topicKey: project.topic_key,
    latest,
    versions,
    updates,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(project.status),
  };
}

export async function getTopicSnapshot(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  version: number,
): Promise<TopicSnapshotDto | null> {
  await projectRow(conn, projectId);
  const result = await conn.pool.query<Row>(
    `SELECT project_id, version, topic_key, reason, content, content_hash, created_at
     FROM topic_snapshots WHERE project_id = $1::uuid AND version = $2`,
    [projectId, version],
  );
  return result.rows[0] ? toDto(result.rows[0]) : null;
}

/**
 * Freezes the live topic as the next version. Unchanged content creates no new version.
 * Not possible while the project is in review, approved or archived.
 */
export async function acceptTopicUpdates(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const project = await projectRow(conn, projectId);
  if (!project.topic_key) throw new NoProjectTopic();
  const live = await liveTopicState(conn, project.topic_key);
  if (!live) throw new TopicNotFound();
  const created = await conn.db.transaction(async (tx) => {
    const locked = await tx.execute<{ status: string; topic_key: string | null }>(
      sql`SELECT status, topic_key FROM video_projects WHERE id = ${projectId}::uuid AND deleted_at IS NULL FOR UPDATE`,
    );
    const row = locked.rows[0];
    if (!row) throw new ProjectNotFound(projectId);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(row.status))
      throw new ProjectTopicLocked();
    if (row.topic_key !== live.topic.key) throw new NoProjectTopic();
    const last = await tx.execute<{ content_hash: string }>(
      sql`SELECT content_hash FROM topic_snapshots WHERE project_id = ${projectId}::uuid ORDER BY version DESC LIMIT 1`,
    );
    if (last.rows[0]?.content_hash === live.hash) return false;
    await insertSnapshot(tx, projectId, live, 'accepted_updates');
    return true;
  });
  return { created, ...(await getTopicSnapshots(conn, projectId)) };
}
