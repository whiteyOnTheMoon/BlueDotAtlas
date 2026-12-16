import type { AuditFact, LlmFact, RenderFact, TakeFact } from '@bluedotatlas/core/production-log';
import type { ReturnTypeOfOpenDatabase } from './types.js';

type Conn = ReturnTypeOfOpenDatabase;
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/**
 * Roadmap 139 (DEC-170): everything the production log is made of, read only from records the
 * system already keeps. Throws nothing for an unknown project (the caller checks it).
 */
export async function productionLogFacts(conn: Conn, projectId: string) {
  const audit = await conn.pool.query<{
    event_type: string;
    details: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT event_type, details, created_at FROM audit_events WHERE project_id = $1::uuid
     ORDER BY created_at, id LIMIT 2000`,
    [projectId],
  );
  const llm = await conn.pool.query<{
    purpose: string;
    status: 'succeeded' | 'failed';
    error_code: string | null;
    cost_eur: string;
    duration_ms: number;
    created_at: Date;
  }>(
    `SELECT purpose, status, error_code, cost_eur, duration_ms, created_at FROM llm_generations
     WHERE project_id = $1::uuid ORDER BY created_at, id LIMIT 2000`,
    [projectId],
  );
  const takes = await conn.pool.query<{
    id: string;
    status: string;
    error_code: string | null;
    cost_eur: string;
    generated_segments: number;
    reused_segments: number;
    failed_segments: number;
    created_at: Date;
    finished_at: Date | null;
  }>(
    `SELECT id, status, error_code, cost_eur, generated_segments, reused_segments,
       failed_segments, created_at, finished_at
     FROM narration_takes WHERE project_id = $1::uuid ORDER BY created_at, id LIMIT 500`,
    [projectId],
  );
  const renders = await conn.pool.query<{
    id: string;
    status: string;
    error_code: string | null;
    manifest: { filmSeconds?: number };
    created_at: Date;
    started_at: Date | null;
    finished_at: Date | null;
  }>(
    `SELECT r.id, r.status, r.error_code, r.manifest, r.created_at, r.started_at, r.finished_at
     FROM render_jobs r JOIN project_versions v ON v.id = r.project_version_id
     WHERE v.project_id = $1::uuid AND r.deleted_at IS NULL
     ORDER BY r.created_at, r.id LIMIT 500`,
    [projectId],
  );
  return {
    audit: audit.rows.map((r): AuditFact => ({
      at: iso(r.created_at)!,
      type: r.event_type,
      details: r.details ?? {},
    })),
    llm: llm.rows.map((r): LlmFact => ({
      at: iso(r.created_at)!,
      purpose: r.purpose,
      status: r.status,
      errorCode: r.error_code,
      costEur: Number(r.cost_eur),
      durationMs: Number(r.duration_ms),
    })),
    takes: takes.rows.map((r): TakeFact => ({
      id: r.id,
      at: iso(r.created_at)!,
      finishedAt: iso(r.finished_at),
      status: r.status,
      errorCode: r.error_code,
      costEur: Number(r.cost_eur),
      generated: Number(r.generated_segments),
      reused: Number(r.reused_segments),
      failed: Number(r.failed_segments),
    })),
    renders: renders.rows.map((r): RenderFact => ({
      id: r.id,
      createdAt: iso(r.created_at)!,
      startedAt: iso(r.started_at),
      finishedAt: iso(r.finished_at),
      status: r.status,
      errorCode: r.error_code,
      filmSeconds: typeof r.manifest?.filmSeconds === 'number' ? r.manifest.filmSeconds : null,
    })),
  };
}
