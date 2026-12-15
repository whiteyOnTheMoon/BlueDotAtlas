import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  scriptSeconds,
  validateScriptDocument,
  type ScriptDocumentV1,
} from '@bluedotatlas/core/script-model';
import { approvalViolations } from '@bluedotatlas/core/script-editor';
import { canonicalJson } from '@bluedotatlas/core/topic-snapshot';
import { ProjectNotFound } from './project-service.js';
import { auditEvents, scriptVersionOrigins, scriptVersions } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 112: script versions (`script.v1`) per project, append-only. A save validates the
 * document, binds it to an existing topic snapshot (095) and refuses lost updates: the caller
 * names the version it edited, and a newer version in between is a conflict.
 */
export type ScriptOrigin = (typeof scriptVersionOrigins)[number];

export class ScriptInvalid extends Error {
  constructor(readonly errors: string[]) {
    super('The script is not a valid script.v1 document');
    this.name = 'ScriptInvalid';
  }
}

export class ScriptSnapshotMismatch extends Error {
  constructor() {
    super(
      'The script must be based on an existing topic snapshot of the topic selected for this project',
    );
    this.name = 'ScriptSnapshotMismatch';
  }
}

export class ScriptGenerationMissing extends Error {
  constructor() {
    super('Generated versions need a successful generation of this project');
    this.name = 'ScriptGenerationMissing';
  }
}

/** Roadmap 119: the new version would change or drop an approved section without reopening it. */
export class ScriptApprovalViolation extends Error {
  constructor(readonly violations: string[]) {
    super('Approved sections are protected: ' + violations.join('; '));
    this.name = 'ScriptApprovalViolation';
  }
}

export class ScriptVersionConflict extends Error {
  constructor(readonly latestVersion: number | null) {
    super('A newer script version exists; reload before saving');
    this.name = 'ScriptVersionConflict';
  }
}

export type ScriptVersionSummary = {
  version: number;
  parentVersion: number | null;
  origin: ScriptOrigin;
  note: string;
  snapshotVersion: number;
  contentHash: string;
  generationId: string | null;
  createdBy: string;
  createdAt: string;
  seconds: number;
  sections: { id: string; key: string; status: string }[];
};

export type ScriptVersionDto = ScriptVersionSummary & {
  projectId: string;
  document: ScriptDocumentV1;
};

type Row = {
  project_id: string;
  version: number;
  parent_version: number | null;
  origin: ScriptOrigin;
  note: string;
  snapshot_version: number;
  content: ScriptDocumentV1;
  content_hash: string;
  generation_id: string | null;
  created_by: string;
  created_at: Date | string;
};

const summary = (r: Row): ScriptVersionSummary => ({
  version: r.version,
  parentVersion: r.parent_version,
  origin: r.origin,
  note: r.note,
  snapshotVersion: r.snapshot_version,
  contentHash: r.content_hash,
  generationId: r.generation_id,
  createdBy: r.created_by,
  createdAt: new Date(r.created_at).toISOString(),
  seconds: scriptSeconds(r.content),
  sections: r.content.sections.map((s) => ({ id: s.id, key: s.key, status: s.status })),
});
const toDto = (r: Row): ScriptVersionDto => ({
  projectId: r.project_id,
  ...summary(r),
  document: r.content,
});

const COLUMNS =
  'project_id, version, parent_version, origin, note, snapshot_version, content, content_hash, generation_id, created_by, created_at';

export const scriptHash = (doc: ScriptDocumentV1) =>
  createHash('sha256').update(canonicalJson(doc)).digest('hex');

async function assertProject(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const r = await conn.pool.query(
    'SELECT 1 FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
    [projectId],
  );
  if (!r.rows[0]) throw new ProjectNotFound(projectId);
}

/** Latest version (or a given one) with its document; null when the project has none. */
export async function getScriptVersion(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  version?: number,
): Promise<ScriptVersionDto | null> {
  await assertProject(conn, projectId);
  const result =
    version === undefined
      ? await conn.pool.query<Row>(
          `SELECT ${COLUMNS} FROM script_versions WHERE project_id = $1::uuid ORDER BY version DESC LIMIT 1`,
          [projectId],
        )
      : await conn.pool.query<Row>(
          `SELECT ${COLUMNS} FROM script_versions WHERE project_id = $1::uuid AND version = $2`,
          [projectId, version],
        );
  return result.rows[0] ? toDto(result.rows[0]) : null;
}

export async function listScriptVersions(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
): Promise<ScriptVersionSummary[]> {
  await assertProject(conn, projectId);
  const result = await conn.pool.query<Row>(
    `SELECT ${COLUMNS} FROM script_versions WHERE project_id = $1::uuid ORDER BY version DESC`,
    [projectId],
  );
  return result.rows.map(summary);
}

/**
 * Saves the next version. `parentVersion` is the version the caller edited (null for the
 * first script); if a newer version exists the save is refused. An unchanged document
 * creates no new version.
 */
export async function saveScriptVersion(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: {
    document: unknown;
    parentVersion: number | null;
    origin: ScriptOrigin;
    note?: string;
    /** Required for `generated` and `regenerated` (113): the LLM generation it came from. */
    generationId?: string | null;
    createdBy?: string;
  },
): Promise<{ created: boolean; version: ScriptVersionDto }> {
  const parsed = validateScriptDocument(input.document);
  if (!parsed.ok) throw new ScriptInvalid(parsed.errors);
  const doc = parsed.document;
  if (doc.projectId !== projectId) throw new ScriptInvalid(['projectId: does not match']);
  const hash = scriptHash(doc);
  const created = await conn.db.transaction(async (tx) => {
    const project = await tx.execute<{ topic_key: string | null }>(
      sql`SELECT topic_key FROM video_projects WHERE id = ${projectId}::uuid AND deleted_at IS NULL FOR UPDATE`,
    );
    if (!project.rows[0]) throw new ProjectNotFound(projectId);
    const snapshot = await tx.execute<{ content_hash: string; topic_key: string }>(
      sql`SELECT content_hash, topic_key FROM topic_snapshots WHERE project_id = ${projectId}::uuid AND version = ${doc.basedOn.snapshotVersion}`,
    );
    if (snapshot.rows[0]?.content_hash !== doc.basedOn.snapshotHash) {
      throw new ScriptSnapshotMismatch();
    }
    // Roadmap 133: only research of the topic that is selected now may feed the script.
    const selected = project.rows[0].topic_key;
    if (selected !== null && selected !== snapshot.rows[0].topic_key) {
      throw new ScriptSnapshotMismatch();
    }
    const generationId = input.generationId ?? null;
    if (input.origin === 'generated' || input.origin === 'regenerated' || generationId) {
      const generation = generationId
        ? await tx.execute<{ status: string; project_id: string | null }>(
            sql`SELECT status, project_id FROM llm_generations WHERE id = ${generationId}::uuid`,
          )
        : null;
      const g = generation?.rows[0];
      if (!g || g.status !== 'succeeded' || g.project_id !== projectId) {
        throw new ScriptGenerationMissing();
      }
    }
    const latest = await tx.execute<{
      version: number;
      content_hash: string;
      content: ScriptDocumentV1;
    }>(
      sql`SELECT version, content_hash, content FROM script_versions WHERE project_id = ${projectId}::uuid ORDER BY version DESC LIMIT 1`,
    );
    const last = latest.rows[0] ? Number(latest.rows[0].version) : null;
    if (last !== input.parentVersion) throw new ScriptVersionConflict(last);
    if (latest.rows[0]?.content_hash === hash) return false;
    const violations = approvalViolations(latest.rows[0]?.content ?? null, doc);
    if (violations.length) throw new ScriptApprovalViolation(violations);
    const version = (last ?? 0) + 1;
    await tx.insert(scriptVersions).values({
      projectId,
      version,
      parentVersion: last,
      origin: input.origin,
      note: (input.note ?? '').slice(0, 500),
      snapshotVersion: doc.basedOn.snapshotVersion,
      content: doc as unknown as Record<string, unknown>,
      contentHash: hash,
      generationId,
      createdBy: input.createdBy ?? 'admin',
    });
    await tx.insert(auditEvents).values({
      projectId,
      targetKind: 'project',
      targetId: projectId,
      eventType: 'project.script_version',
      details: { version, origin: input.origin, contentHash: hash, generationId },
    });
    return true;
  });
  const version = await getScriptVersion(conn, projectId);
  return { created, version: version! };
}
