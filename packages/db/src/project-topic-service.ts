import { sql } from 'drizzle-orm';
import { auditEvents } from './schema.js';
import { ProjectNotFound } from './project-service.js';
import { getTopicClusterByKey, type TopicClusterDto } from './topic-cluster-service.js';
import { insertSnapshot, liveTopicState } from './topic-snapshot-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 094: the topic a video project is about (studio step 3). The project stores the
 * stable cluster key and the label at selection time; 095 freezes the full topic later.
 * Selecting is binding: it is audited and only possible while the project is editable.
 * Every selection freezes a topic snapshot (095).
 */
export class ProjectTopicLocked extends Error {
  constructor() {
    super('Project topic cannot be changed in the current project status');
    this.name = 'ProjectTopicLocked';
  }
}

export class TopicNotFound extends Error {
  constructor() {
    super('Topic not found');
    this.name = 'TopicNotFound';
  }
}

export const TOPIC_LOCKED_STATUSES = ['in_review', 'approved', 'archived'] as const;

export type ProjectTopicDto = {
  projectId: string;
  topicKey: string | null;
  label: string | null;
  selectedAt: string | null;
  /** The topic as it is now; null when none is selected or the cluster no longer exists. */
  topic: TopicClusterDto | null;
  /** A topic was selected but its cluster is gone (e.g. after a rebuild without members). */
  missing: boolean;
  locked: boolean;
};

type Row = {
  id: string;
  status: string;
  topic_key: string | null;
  topic_label: string | null;
  topic_selected_at: Date | string | null;
};

async function toDto(conn: ReturnTypeOfOpenDatabase, row: Row): Promise<ProjectTopicDto> {
  const topic = row.topic_key ? await getTopicClusterByKey(conn, row.topic_key) : null;
  return {
    projectId: row.id,
    topicKey: row.topic_key,
    label: row.topic_label,
    selectedAt: row.topic_selected_at ? new Date(row.topic_selected_at).toISOString() : null,
    topic,
    missing: row.topic_key !== null && topic === null,
    locked: (TOPIC_LOCKED_STATUSES as readonly string[]).includes(row.status),
  };
}

export async function getProjectTopic(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const result = await conn.pool.query<Row>(
    `SELECT id, status, topic_key, topic_label, topic_selected_at FROM video_projects
     WHERE id = $1::uuid AND deleted_at IS NULL`,
    [projectId],
  );
  if (!result.rows[0]) throw new ProjectNotFound(projectId);
  return toDto(conn, result.rows[0]);
}

/** Assigns (or with `null` clears) the project's topic. Idempotent for the same key. */
export async function selectProjectTopic(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  topicKey: string | null,
): Promise<ProjectTopicDto> {
  const topic = topicKey ? await getTopicClusterByKey(conn, topicKey) : null;
  if (topicKey && !topic) throw new TopicNotFound();
  // Roadmap 095: the state frozen as the next snapshot when the topic changes.
  const live = topic ? await liveTopicState(conn, topic.key, topic) : null;
  const updated = await conn.db.transaction(async (tx) => {
    const locked = await tx.execute<Row>(
      // Raw SQL keeps the row lock and the column list explicit.
      sqlLock(projectId),
    );
    const before = locked.rows[0];
    if (!before) throw new ProjectNotFound(projectId);
    if ((TOPIC_LOCKED_STATUSES as readonly string[]).includes(before.status))
      throw new ProjectTopicLocked();
    if (before.topic_key === topicKey) return before;
    const after = await tx.execute<Row>(sqlUpdate(projectId, topicKey, topic?.label ?? null));
    await tx.insert(auditEvents).values({
      projectId,
      targetKind: 'project',
      targetId: projectId,
      eventType: topicKey ? 'project.topic_selected' : 'project.topic_cleared',
      details: {
        from: before.topic_key,
        to: topicKey,
        ...(topic ? { label: topic.label, score: topic.scorecard.overall } : {}),
      },
    });
    if (live) await insertSnapshot(tx, projectId, live, 'selected');
    return after.rows[0]!;
  });
  return toDto(conn, updated);
}

function sqlLock(projectId: string) {
  return sql`SELECT id, status, topic_key, topic_label, topic_selected_at FROM video_projects
    WHERE id = ${projectId}::uuid AND deleted_at IS NULL FOR UPDATE`;
}

function sqlUpdate(projectId: string, topicKey: string | null, label: string | null) {
  return sql`UPDATE video_projects SET topic_key = ${topicKey},
      topic_label = ${label ? label.slice(0, 200) : null},
      topic_selected_at = ${topicKey ? sql`NOW()` : null}, updated_at = NOW()
    WHERE id = ${projectId}::uuid
    RETURNING id, status, topic_key, topic_label, topic_selected_at`;
}
