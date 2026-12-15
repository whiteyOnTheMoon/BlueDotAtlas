import {
  DEFAULT_LANGUAGE,
  PROJECT_BRIEF_VERSION,
  type ProjectBriefInput,
  type ProjectLanguage,
} from '@bluedotatlas/core/project-brief';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 131 (DEC-162): the "New Video" basics of a project. The title lives on the project
 * (023); language, target length and note are append-only brief revisions. A change names the
 * revision it was made on; from review on the basics are locked.
 */
export class BriefConflict extends Error {
  constructor(readonly currentRevision: number) {
    super('The project basics changed in the meantime; reload and try again');
    this.name = 'BriefConflict';
  }
}

export class BriefLocked extends Error {
  constructor() {
    super(
      'The project basics cannot be changed while the project is in review, approved or archived',
    );
    this.name = 'BriefLocked';
  }
}

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };
type ProjectRow = {
  title: string;
  status: string;
  created_at: Date | string;
  updated_at: Date | string;
};
type BriefRow = {
  revision: number;
  language: ProjectLanguage;
  target_minutes: number | null;
  note: string | null;
  created_at: Date | string;
};

const locked = (status: string) => (TOPIC_LOCKED_STATUSES as readonly string[]).includes(status);

async function projectRow(db: Queryable, id: string, lock = false) {
  const result = await db.query<ProjectRow>(
    `SELECT title, status, created_at, updated_at FROM video_projects
     WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0];
}

async function latestBrief(db: Queryable, projectId: string) {
  const result = await db.query<BriefRow>(
    `SELECT revision, language, target_minutes, note, created_at FROM project_briefs
     WHERE project_id = $1::uuid ORDER BY revision DESC LIMIT 1`,
    [projectId],
  );
  return result.rows[0] ?? null;
}

function toDto(projectId: string, project: ProjectRow, brief: BriefRow | null) {
  return {
    version: PROJECT_BRIEF_VERSION,
    projectId,
    title: project.title,
    status: project.status,
    // Projects created before 131 have no brief revision yet: the defaults apply.
    revision: brief?.revision ?? 0,
    language: brief?.language ?? DEFAULT_LANGUAGE,
    targetMinutes: brief?.target_minutes ?? null,
    note: brief?.note ?? null,
    createdAt: new Date(project.created_at).toISOString(),
    updatedAt: new Date(brief?.created_at ?? project.updated_at).toISOString(),
    locked: locked(project.status),
  };
}

export type ProjectBriefDto = ReturnType<typeof toDto>;

export async function getProjectBrief(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const project = await projectRow(conn.pool, projectId);
  return toDto(projectId, project, await latestBrief(conn.pool, projectId));
}

/** Saves the whole set as the next revision (and renames the project if the title changed). */
export async function saveProjectBrief(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: { title: string; expectedRevision: number } & ProjectBriefInput,
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const project = await projectRow(client, projectId, true);
    if (locked(project.status)) throw new BriefLocked();
    const current = await latestBrief(client, projectId);
    const revision = current?.revision ?? 0;
    if (revision !== input.expectedRevision) throw new BriefConflict(revision);
    const changed = {
      title: input.title !== project.title,
      language: input.language !== (current?.language ?? DEFAULT_LANGUAGE),
      targetMinutes: input.targetMinutes !== (current?.target_minutes ?? null),
      note: input.note !== (current?.note ?? null),
    };
    const fields = Object.entries(changed)
      .filter(([, v]) => v)
      .map(([k]) => k);
    if (!fields.length) {
      await client.query('COMMIT');
      return { saved: false, brief: toDto(projectId, project, current) };
    }
    if (changed.title)
      await client.query(
        `UPDATE video_projects SET title = $2, updated_at = now() WHERE id = $1::uuid`,
        [projectId, input.title],
      );
    await client.query(
      `INSERT INTO project_briefs (project_id, revision, language, target_minutes, note)
       VALUES ($1::uuid, $2, $3, $4, $5)`,
      [projectId, revision + 1, input.language, input.targetMinutes, input.note],
    );
    await client.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.brief_changed', $2::jsonb)`,
      [projectId, JSON.stringify({ revision: revision + 1, fields })],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { saved: true, brief: await getProjectBrief(conn, projectId) };
}
