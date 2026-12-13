import {
  assessClaim,
  ClaimValidationError,
  periodInOrder,
  evidenceReadiness,
  statusChangeProblems,
  type ClaimAssessment,
  type ClaimConfidence,
  type ClaimInput,
  type ClaimIssue,
  type ClaimKind,
  type ClaimPatch,
  type ClaimStatus,
  type EvidenceInput,
  type EvidenceKind,
  type EvidenceStance,
} from '@bluedotatlas/core/claims';
import {
  claimTiming,
  dataStand,
  type ClaimTiming,
  type DataStand,
} from '@bluedotatlas/core/research-dates';
import { reviewClaim, reviewSummary, type ClaimReview } from '@bluedotatlas/core/research-review';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 090: claims and evidence. The rules live in core (`assessClaim`,
 * `statusChangeProblems`); this service stores, enforces them in transactions and never
 * deletes evidence (it is withdrawn instead).
 */
export class ClaimNotFound extends Error {
  constructor() {
    super('Claim not found');
    this.name = 'ClaimNotFound';
  }
}

/** A change would hide missing evidence (e.g. a key figure "supported" without primary). */
export class ClaimRuleError extends Error {
  constructor(readonly issues: ClaimIssue[]) {
    super('Claim rule: ' + issues.join(', '));
    this.name = 'ClaimRuleError';
  }
}

/** A referenced project or news item does not exist. */
export class ClaimReferenceError extends Error {
  constructor(readonly field: 'projectId' | 'newsItemId') {
    super('Unknown ' + field);
    this.name = 'ClaimReferenceError';
  }
}

export type EvidenceDto = {
  id: string;
  kind: EvidenceKind;
  stance: EvidenceStance;
  newsItemId: string | null;
  url: string;
  publisher: string;
  locator: string;
  excerpt: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
  dataAsOf: string | null;
  reportedValue: number | null;
  note: string | null;
  addedAt: string;
  withdrawnAt: string | null;
};

export type ClaimDto = {
  id: string;
  topicKey: string | null;
  projectId: string | null;
  statement: string;
  kind: ClaimKind;
  keyFigure: boolean;
  value: number | null;
  unit: string | null;
  observedAt: string | null;
  observedUntil: string | null;
  status: ClaimStatus;
  confidence: ClaimConfidence;
  uncertaintyNote: string | null;
  createdAt: string;
  updatedAt: string;
  evidence: EvidenceDto[];
  assessment: ClaimAssessment;
  /** Roadmap 091: observation vs publication vs update, and how a script may date it. */
  timing: ClaimTiming;
  /** Roadmap 092: confirmed / qualified / unclear / blocked, with reasons and differing figures. */
  review: ClaimReview;
};

type ClaimRow = {
  id: string;
  topic_key: string | null;
  project_id: string | null;
  statement: string;
  kind: ClaimKind;
  key_figure: boolean;
  value: number | null;
  unit: string | null;
  observed_at: Date | null;
  observed_until: Date | null;
  status: ClaimStatus;
  confidence: ClaimConfidence;
  uncertainty_note: string | null;
  created_at: Date;
  updated_at: Date;
  evidence: EvidenceDto[];
};

const TS = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const SELECT = `
  SELECT c.*, COALESCE(e.evidence, '[]'::jsonb) AS evidence
  FROM claims c
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'id', x.id, 'kind', x.kind, 'stance', x.stance, 'newsItemId', x.news_item_id,
      'url', x.url, 'publisher', x.publisher, 'locator', x.locator, 'excerpt', x.excerpt,
      'publishedAt', ${TS('x.published_at')},
      'updatedAt', ${TS('x.source_updated_at')}, 'dataAsOf', ${TS('x.data_as_of')},
      'reportedValue', x.reported_value, 'note', x.note, 'addedAt', ${TS('x.added_at')},
      'withdrawnAt', ${TS('x.withdrawn_at')}) ORDER BY x.added_at, x.id) AS evidence
    FROM claim_evidence x WHERE x.claim_id = c.id
  ) e ON TRUE`;

const timingEvidence = (e: EvidenceDto) => ({
  publisher: e.publisher,
  publishedAt: e.publishedAt,
  updatedAt: e.updatedAt,
  dataAsOf: e.dataAsOf,
  withdrawn: e.withdrawnAt !== null,
});

function dto(r: ClaimRow): ClaimDto {
  const evidence = r.evidence;
  return {
    id: r.id,
    topicKey: r.topic_key,
    projectId: r.project_id,
    statement: r.statement,
    kind: r.kind,
    keyFigure: r.key_figure,
    value: r.value,
    unit: r.unit,
    observedAt: r.observed_at?.toISOString() ?? null,
    observedUntil: r.observed_until?.toISOString() ?? null,
    status: r.status,
    confidence: r.confidence,
    uncertaintyNote: r.uncertainty_note,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    evidence,
    assessment: assessClaim(
      { keyFigure: r.key_figure, status: r.status, uncertaintyNote: r.uncertainty_note },
      evidence.map((e) => ({ kind: e.kind, stance: e.stance, withdrawn: e.withdrawnAt !== null })),
    ),
    timing: claimTiming(
      {
        kind: r.kind,
        observedAt: r.observed_at?.toISOString() ?? null,
        observedUntil: r.observed_until?.toISOString() ?? null,
      },
      evidence.map(timingEvidence),
    ),
    review: reviewClaim(
      {
        statement: r.statement,
        keyFigure: r.key_figure,
        value: r.value,
        unit: r.unit,
        status: r.status,
        confidence: r.confidence,
        uncertaintyNote: r.uncertainty_note,
      },
      evidence.map((e) => ({
        kind: e.kind,
        stance: e.stance,
        publisher: e.publisher,
        reportedValue: e.reportedValue,
        withdrawn: e.withdrawnAt !== null,
      })),
    ),
  };
}

type Queryable = { query: ReturnTypeOfOpenDatabase['pool']['query'] };

async function load(db: Queryable, id: string): Promise<ClaimDto | null> {
  const result = await db.query<ClaimRow>(`${SELECT} WHERE c.id = $1::uuid`, [id]);
  return result.rows[0] ? dto(result.rows[0]) : null;
}

export async function getClaim({ pool }: ReturnTypeOfOpenDatabase, id: string) {
  return load(pool, id);
}

export type ClaimQuery = { topicKey?: string; projectId?: string };

/** Claims of a topic or project, oldest first, with the topic's evidence readiness. */
export async function listClaims({ pool }: ReturnTypeOfOpenDatabase, query: ClaimQuery) {
  const result = await pool.query<ClaimRow>(
    `${SELECT}
     WHERE ($1::text IS NULL OR c.topic_key = $1::text)
       AND ($2::uuid IS NULL OR c.project_id = $2::uuid)
     ORDER BY c.created_at, c.id
     LIMIT 500`,
    [query.topicKey ?? null, query.projectId ?? null],
  );
  const claims = result.rows.map(dto);
  const stand: DataStand = dataStand(claims.flatMap((c) => c.evidence.map(timingEvidence)));
  return {
    claims,
    dataStand: stand,
    review: reviewSummary(claims),
    readiness: evidenceReadiness(
      claims.map((c) => ({ id: c.id, keyFigure: c.keyFigure, assessment: c.assessment })),
    ),
  };
}

function isForeignKey(error: unknown, constraint: string) {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === '23503' &&
    String((error as { constraint?: string }).constraint ?? '').includes(constraint)
  );
}

export async function createClaim({ pool }: ReturnTypeOfOpenDatabase, input: ClaimInput) {
  // A new claim has no evidence yet: "supported"/"refuted" cannot be its starting status.
  const problems = statusChangeProblems(input, []);
  if (problems.length) throw new ClaimRuleError(problems);
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO claims (topic_key, project_id, statement, kind, key_figure, value, unit,
         observed_at, status, confidence, uncertainty_note, observed_until)
       VALUES ($1, $2::uuid, $3, $4::bda_claim_kind, $5, $6, $7, $8::timestamptz,
         $9::bda_claim_status, $10::bda_claim_confidence, $11, $12::timestamptz)
       RETURNING id`,
      [
        input.topicKey,
        input.projectId,
        input.statement,
        input.kind,
        input.keyFigure,
        input.value,
        input.unit,
        input.observedAt,
        input.status,
        input.confidence,
        input.uncertaintyNote,
        input.observedUntil,
      ],
    );
    return (await load(pool, inserted.rows[0]!.id))!;
  } catch (error) {
    if (isForeignKey(error, 'project_id')) throw new ClaimReferenceError('projectId');
    throw error;
  }
}

async function inTransaction<T>(
  { pool }: ReturnTypeOfOpenDatabase,
  work: (client: Queryable) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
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

async function lockClaim(db: Queryable, id: string) {
  const locked = await db.query('SELECT id FROM claims WHERE id = $1::uuid FOR UPDATE', [id]);
  if (!locked.rowCount) throw new ClaimNotFound();
  return (await load(db, id))!;
}

export async function updateClaim(conn: ReturnTypeOfOpenDatabase, id: string, patch: ClaimPatch) {
  return inTransaction(conn, async (db) => {
    const current = await lockClaim(db, id);
    const next = { ...current, ...patch };
    if (next.kind === 'measurement' && next.value === null)
      throw new ClaimValidationError(['value']);
    if (!periodInOrder(next)) throw new ClaimValidationError(['observedUntil']);
    const problems = statusChangeProblems(
      next,
      current.evidence.map((e) => ({
        kind: e.kind,
        stance: e.stance,
        withdrawn: e.withdrawnAt !== null,
      })),
    );
    if (problems.length) throw new ClaimRuleError(problems);
    await db.query(
      `UPDATE claims SET statement = $2, key_figure = $3, value = $4, unit = $5,
         observed_at = $6::timestamptz, status = $7::bda_claim_status,
         confidence = $8::bda_claim_confidence, uncertainty_note = $9,
         observed_until = $10::timestamptz, updated_at = NOW()
       WHERE id = $1::uuid`,
      [
        id,
        next.statement,
        next.keyFigure,
        next.value,
        next.unit,
        next.observedAt,
        next.status,
        next.confidence,
        next.uncertaintyNote,
        next.observedUntil,
      ],
    );
    return (await load(db, id))!;
  });
}

export async function addEvidence(
  conn: ReturnTypeOfOpenDatabase,
  claimId: string,
  input: EvidenceInput,
) {
  return inTransaction(conn, async (db) => {
    await lockClaim(db, claimId);
    if (input.newsItemId) {
      const item = await db.query(
        `SELECT 1 FROM source_entries n JOIN news_sources s ON s.id = n.source_id
         WHERE n.id = $1::uuid AND s.deleted_at IS NULL`,
        [input.newsItemId],
      );
      if (!item.rowCount) throw new ClaimReferenceError('newsItemId');
    }
    await db.query(
      `INSERT INTO claim_evidence (claim_id, kind, stance, news_item_id, url, publisher, locator,
         excerpt, published_at, note, source_updated_at, data_as_of, reported_value)
       VALUES ($1::uuid, $2::bda_evidence_kind, $3::bda_evidence_stance, $4::uuid, $5, $6, $7,
         $8, $9::timestamptz, $10, $11::timestamptz, $12::timestamptz, $13)`,
      [
        claimId,
        input.kind,
        input.stance,
        input.newsItemId,
        input.url,
        input.publisher,
        input.locator,
        input.excerpt,
        input.publishedAt,
        input.note,
        input.updatedAt,
        input.dataAsOf,
        input.reportedValue,
      ],
    );
    await db.query('UPDATE claims SET updated_at = NOW() WHERE id = $1::uuid', [claimId]);
    return (await load(db, claimId))!;
  });
}

/**
 * Withdraws evidence (it stays visible, marked withdrawn, and stops counting). If the claim's
 * status no longer holds without it, the status falls back to `unverified` — a claim never
 * keeps "supported" on evidence that was withdrawn.
 */
export async function withdrawEvidence(
  conn: ReturnTypeOfOpenDatabase,
  claimId: string,
  evidenceId: string,
) {
  return inTransaction(conn, async (db) => {
    const current = await lockClaim(db, claimId);
    const target = current.evidence.find((e) => e.id === evidenceId);
    if (!target) throw new ClaimNotFound();
    if (target.withdrawnAt === null) {
      await db.query('UPDATE claim_evidence SET withdrawn_at = NOW() WHERE id = $1::uuid', [
        evidenceId,
      ]);
      const remaining = current.evidence
        .filter((e) => e.id !== evidenceId)
        .map((e) => ({ kind: e.kind, stance: e.stance, withdrawn: e.withdrawnAt !== null }));
      const downgrade = statusChangeProblems(current, remaining).length > 0;
      await db.query(
        `UPDATE claims SET updated_at = NOW(),
           status = CASE WHEN $2 THEN 'unverified'::bda_claim_status ELSE status END
         WHERE id = $1::uuid`,
        [claimId, downgrade],
      );
    }
    return (await load(db, claimId))!;
  });
}
