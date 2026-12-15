import {
  autoPreselect,
  MEDIA_SELECTION_VERSION,
  rankSceneOptions,
  sceneSelection,
  type MediaSelection,
  type SceneSelectionInput,
} from '@bluedotatlas/core/media-selection';
import { CoverageSceneUnknown, sceneMediaInputs } from './media-coverage-service.js';
import { ProjectMediaLocked } from './project-media-service.js';
import { ProjectNotFound } from './project-service.js';
import { TOPIC_LOCKED_STATUSES } from './project-topic-service.js';
import { SceneSearchNotReady } from './scene-media-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 110 (DEC-160): media selection per scene (MediaSelectionVersion). Every change is the
 * next immutable version with the whole selection. The automatic preselection never changes a
 * confirmed scene or a scene the editor assigned by hand; manual changes name the version they
 * were made on, so a parallel change is refused instead of overwritten.
 */
export class SelectionConflict extends Error {
  constructor(readonly currentVersion: number) {
    super('The selection changed in the meantime; reload and try again');
    this.name = 'SelectionConflict';
  }
}

export class SelectionAssetInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SelectionAssetInvalid';
  }
}

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };
type Row = {
  version: number;
  script_version: number;
  script_hash: string;
  origin: 'auto' | 'manual';
  changed: string[];
  selection: MediaSelection;
  created_at: Date | string;
};
const COLUMNS = 'version, script_version, script_hash, origin, changed, selection, created_at';

async function projectStatus(db: Queryable, id: string, lock = false) {
  const result = await db.query<{ status: string }>(
    `SELECT status FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  if (!result.rows[0]) throw new ProjectNotFound(id);
  return result.rows[0].status;
}

async function latest(db: Queryable, projectId: string, version: number | null = null) {
  const rows = await db.query<Row>(
    `SELECT ${COLUMNS} FROM media_selection_versions WHERE project_id = $1::uuid
     ${version === null ? '' : 'AND version = $2'} ORDER BY version DESC LIMIT 1`,
    version === null ? [projectId] : [projectId, version],
  );
  return rows.rows[0] ?? null;
}

const isLocked = (status: string) => (TOPIC_LOCKED_STATUSES as readonly string[]).includes(status);

/** The latest (or a given) selection with ranked options per scene, or why there is none. */
export async function getMediaSelection(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  version: number | null = null,
) {
  const status = await projectStatus(conn.pool, projectId);
  const versions = await conn.pool.query<{ version: number; origin: string; changed: string[] }>(
    `SELECT version, origin, changed FROM media_selection_versions WHERE project_id = $1::uuid
     ORDER BY version DESC LIMIT 50`,
    [projectId],
  );
  const row = await latest(conn.pool, projectId, version);
  let inputs;
  try {
    inputs = await sceneMediaInputs(conn, projectId);
  } catch (error) {
    if (!(error instanceof SceneSearchNotReady)) throw error;
    return {
      projectId,
      locked: isLocked(status),
      available: false as const,
      notReady: error.message,
      run: null,
      stale: false,
      scenes: [],
      versions: versions.rows,
    };
  }
  const { source, plan, assets } = inputs;
  const selection = row?.selection ?? {};
  const byId = new Map(assets.map((a) => [a.id, a]));
  const scenes = plan.needs
    .filter((n) => !n.skipped)
    .map((need) => {
      const s = sceneSelection(selection, need.segmentId);
      return {
        segmentId: need.segmentId,
        section: need.section,
        kind: need.kind,
        subject: need.subject,
        durationSeconds: need.durationSeconds,
        shotsNeeded: need.shotsNeeded,
        ...s,
        /** Assigned items that are no longer approved for the project (104). */
        missing: s.assigned.filter((id) => !byId.has(id)),
        options: rankSceneOptions({
          need,
          segment: source.segments.find((x) => x.segmentId === need.segmentId),
          assets,
          favorites: s.favorites,
        }),
      };
    });
  return {
    projectId,
    locked: isLocked(status),
    available: true as const,
    notReady: null,
    version: MEDIA_SELECTION_VERSION,
    script: { version: plan.scriptVersion },
    run: row
      ? {
          version: row.version,
          scriptVersion: row.script_version,
          origin: row.origin,
          changed: row.changed,
          createdAt: new Date(row.created_at).toISOString(),
        }
      : null,
    stale: !!row && row.script_hash !== plan.scriptHash,
    scenes,
    versions: versions.rows,
  };
}

async function insert(
  client: Queryable,
  projectId: string,
  input: {
    version: number;
    scriptVersion: number;
    scriptHash: string;
    origin: 'auto' | 'manual';
    changed: string[];
    selection: MediaSelection;
  },
) {
  await client.query(
    `INSERT INTO media_selection_versions (project_id, version, script_version, script_hash,
       origin, changed, selection)
     VALUES ($1::uuid, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [
      projectId,
      input.version,
      input.scriptVersion,
      input.scriptHash,
      input.origin,
      JSON.stringify(input.changed),
      JSON.stringify(input.selection),
    ],
  );
  await client.query(
    `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
     VALUES ($1::uuid, 'project', $1::uuid, 'project.media_selection', $2::jsonb)`,
    [
      projectId,
      JSON.stringify({
        version: input.version,
        origin: input.origin,
        changed: input.changed,
        scriptVersion: input.scriptVersion,
      }),
    ],
  );
}

async function inTransaction<T>(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  work: (client: Queryable) => Promise<T>,
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    if (isLocked(await projectStatus(client, projectId, true))) throw new ProjectMediaLocked();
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

/**
 * Runs the automatic preselection. Confirmed and hand-assigned scenes stay as they are. A new
 * version is only written when a scene changes; `created` says whether one was.
 */
export async function runAutoPreselection(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const created = await inTransaction(conn, projectId, async (client) => {
    const { source, plan, assets } = await sceneMediaInputs(conn, projectId);
    const row = await latest(client, projectId);
    const result = autoPreselect({
      plan,
      segments: source.segments,
      assets,
      current: row?.selection ?? {},
    });
    if (row && !result.changed.length && row.script_hash === plan.scriptHash) return false;
    await insert(client, projectId, {
      version: (row?.version ?? 0) + 1,
      scriptVersion: plan.scriptVersion,
      scriptHash: plan.scriptHash,
      origin: 'auto',
      changed: result.changed,
      selection: result.selection,
    });
    return true;
  });
  return { created, selection: await getMediaSelection(conn, projectId) };
}

/** Saves the editor's change of one scene as the next version (manual). */
export async function recordSceneSelection(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  input: SceneSelectionInput,
) {
  await inTransaction(conn, projectId, async (client) => {
    const { plan, assets } = await sceneMediaInputs(conn, projectId);
    const row = await latest(client, projectId);
    const current = row?.version ?? 0;
    if (current !== input.expectedVersion) throw new SelectionConflict(current);
    const need = plan.needs.find((n) => n.segmentId === input.segmentId);
    if (!need || need.skipped) throw new CoverageSceneUnknown();
    const kinds = need.kind === 'footage' ? ['video', 'image'] : ['image'];
    const byId = new Map(assets.map((a) => [a.id, a]));
    for (const id of [...input.assigned, ...input.favorites, ...input.rejected]) {
      const a = byId.get(id);
      if (!a) throw new SelectionAssetInvalid('Only media approved for this project can be used');
      if (!kinds.includes(a.kind))
        throw new SelectionAssetInvalid('A still scene only takes images');
    }
    if (input.assigned.some((id) => byId.get(id)!.rights === 'blocked'))
      throw new SelectionAssetInvalid('Media blocked for this project cannot be assigned');
    const selection: MediaSelection = { ...(row?.selection ?? {}) };
    selection[input.segmentId] = {
      assigned: input.assigned,
      rejected: input.rejected,
      favorites: input.favorites,
      confirmed: input.confirmed,
      source: 'manual',
    };
    await insert(client, projectId, {
      version: current + 1,
      scriptVersion: plan.scriptVersion,
      scriptHash: plan.scriptHash,
      origin: 'manual',
      changed: [input.segmentId],
      selection,
    });
  });
  return getMediaSelection(conn, projectId);
}
