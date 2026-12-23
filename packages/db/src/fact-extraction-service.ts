// Roadmap 139 (DEC-171): store automatically extracted facts as claims with evidence.
// Each fact goes through the same rules as a claim entered by hand (090/092): it starts
// unverified, gets its evidence, and only then may become supported (primary evidence).
import { normalizeText } from '@bluedotatlas/core/fact-extraction';
import type { ClaimInput, EvidenceInput } from '@bluedotatlas/core/claims';
import { addEvidence, createClaim, updateClaim } from './claim-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

export type ExtractedClaim = {
  claim: ClaimInput;
  evidence: EvidenceInput;
  status: 'supported' | 'unverified';
};

export type SavedFacts = {
  created: { id: string; statement: string; status: string; evidenceKind: string }[];
  /** Facts whose statement the topic already has (by normalized text). */
  duplicates: number;
};

export async function saveExtractedFacts(
  conn: ReturnTypeOfOpenDatabase,
  topicKey: string,
  items: ExtractedClaim[],
  audit: {
    projectId: string | null;
    generationId: string;
    rejected: number;
    pages: number;
    /** 139 (DEC-180): background pages instead of the topic's reports. */
    background?: boolean;
  },
): Promise<SavedFacts> {
  const existing = await conn.pool.query<{ statement: string }>(
    'SELECT statement FROM claims WHERE topic_key = $1',
    [topicKey],
  );
  const known = new Set(existing.rows.map((r) => normalizeText(r.statement)));
  const created: SavedFacts['created'] = [];
  let duplicates = 0;
  for (const item of items) {
    const key = normalizeText(item.claim.statement);
    if (known.has(key)) {
      duplicates++;
      continue;
    }
    known.add(key);
    const claim = await createClaim(conn, { ...item.claim, topicKey, status: 'unverified' });
    await addEvidence(conn, claim.id, item.evidence);
    const final =
      item.status === 'supported'
        ? await updateClaim(conn, claim.id, { status: 'supported' })
        : claim;
    created.push({
      id: claim.id,
      statement: final.statement,
      status: final.status,
      evidenceKind: item.evidence.kind,
    });
  }
  if (audit.projectId) {
    await conn.pool.query(
      `INSERT INTO audit_events (project_id, target_kind, target_id, event_type, details)
       VALUES ($1::uuid, 'project', $1::uuid, 'project.facts_extracted', $2::jsonb)`,
      [
        audit.projectId,
        JSON.stringify({
          topicKey,
          generationId: audit.generationId,
          created: created.length,
          duplicates,
          rejected: audit.rejected,
          pages: audit.pages,
          ...(audit.background ? { background: true } : {}),
        }),
      ],
    );
  }
  return { created, duplicates };
}
