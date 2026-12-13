import { auditEvents, projectPronunciations } from './schema.js';
import { ProjectNotFound } from './project-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 125: per-video pronunciation overrides, versioned and append-only. Entries are
 * validated by `normalisePronunciations` (core) before they get here.
 */
export class PronunciationVersionConflict extends Error {
  constructor(readonly latestVersion: number | null) {
    super('A newer pronunciation version exists');
    this.name = 'PronunciationVersionConflict';
  }
}

export type PronunciationVersionDto = {
  version: number;
  entries: unknown[];
  note: string;
  createdAt: string;
};

export async function getPronunciations(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<PronunciationVersionDto | null> {
  const r = await conn.pool.query<{
    version: number;
    entries: unknown[];
    note: string;
    created_at: Date;
  }>(
    `SELECT version, entries, note, created_at FROM project_pronunciations
     WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
    [projectId],
  );
  const row = r.rows[0];
  return row
    ? {
        version: row.version,
        entries: row.entries,
        note: row.note,
        createdAt: new Date(row.created_at).toISOString(),
      }
    : null;
}

export async function savePronunciations(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: { parentVersion: number | null; entries: unknown[]; note?: string },
) {
  const exists = await conn.pool.query('SELECT 1 FROM video_projects WHERE id = $1::uuid', [
    projectId,
  ]);
  if (!exists.rowCount) throw new ProjectNotFound(projectId);
  const latest = await getPronunciations(conn, projectId);
  if ((latest?.version ?? null) !== input.parentVersion)
    throw new PronunciationVersionConflict(latest?.version ?? null);
  const version = (latest?.version ?? 0) + 1;
  try {
    await conn.db.transaction(async (tx) => {
      await tx.insert(projectPronunciations).values({
        projectId,
        version,
        entries: input.entries,
        note: (input.note ?? '').trim().slice(0, 500),
      });
      await tx.insert(auditEvents).values({
        projectId,
        targetKind: 'project',
        targetId: projectId,
        eventType: 'project.pronunciations',
        details: { version, entries: input.entries.length },
      });
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string }; code?: string }).cause?.code;
    if (code === '23505') throw new PronunciationVersionConflict(version);
    throw error;
  }
  return (await getPronunciations(conn, projectId))!;
}
