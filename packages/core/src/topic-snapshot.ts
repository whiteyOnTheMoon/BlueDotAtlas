/**
 * Roadmap 095: topic snapshots. When a topic is selected for a project, its research brief,
 * claims and source state are frozen as a numbered snapshot. Later news never changes a
 * snapshot: the difference to the live topic is reported as changes, and only an explicit
 * "accept updates" creates the next version. A script written against snapshot N stays
 * reproducible because snapshot N is never overwritten.
 */
import type { ResearchBrief } from './research-brief.js';

export const TOPIC_SNAPSHOT_SCHEMA = 'topic-snapshot.v1';

export type SnapshotReport = {
  newsItemId: string;
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
};

export type SnapshotClaim = {
  id: string;
  statement: string;
  status: string;
  value: number | null;
  unit: string | null;
  verdict: string;
  activeEvidence: number;
  observedAt: string | null;
  observedUntil: string | null;
};

export type TopicSnapshotContent = {
  schema: typeof TOPIC_SNAPSHOT_SCHEMA;
  topicKey: string;
  label: string;
  /** The brief without its generation time, so equal content hashes equally. */
  brief: Omit<ResearchBrief, 'generatedAt'>;
  claims: SnapshotClaim[];
  reports: SnapshotReport[];
  dataStand: string[];
};

export function snapshotContent(input: {
  topic: {
    key: string;
    label: string;
    members: {
      newsItemId: string;
      title: string;
      originalUrl: string;
      sourceName: string;
      publishedAt: string | null;
    }[];
  };
  claims: {
    id: string;
    statement: string;
    status: string;
    value: number | null;
    unit: string | null;
    observedAt: string | null;
    observedUntil: string | null;
    review: { verdict: string };
    evidence: { withdrawnAt: string | null }[];
  }[];
  brief: ResearchBrief;
}): TopicSnapshotContent {
  const brief: Partial<ResearchBrief> = { ...input.brief };
  delete brief.generatedAt;
  return {
    schema: TOPIC_SNAPSHOT_SCHEMA,
    topicKey: input.topic.key,
    label: input.topic.label,
    brief: brief as Omit<ResearchBrief, 'generatedAt'>,
    claims: input.claims
      .map((c) => ({
        id: c.id,
        statement: c.statement,
        status: c.status,
        value: c.value,
        unit: c.unit,
        verdict: c.review.verdict,
        activeEvidence: c.evidence.filter((e) => e.withdrawnAt === null).length,
        observedAt: c.observedAt,
        observedUntil: c.observedUntil,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    reports: input.topic.members
      .map((m) => ({
        newsItemId: m.newsItemId,
        title: m.title,
        url: m.originalUrl,
        source: m.sourceName,
        publishedAt: m.publishedAt,
      }))
      .sort((a, b) => a.newsItemId.localeCompare(b.newsItemId)),
    dataStand: [...input.brief.dataStand],
  };
}

/** Stable JSON (sorted keys) for hashing: the same content always yields the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonicalJson(o[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

export type SnapshotChangeKind =
  | 'report_added'
  | 'report_removed'
  | 'claim_added'
  | 'claim_removed'
  | 'claim_changed'
  | 'facts_changed'
  | 'data_stand_changed'
  | 'topic_missing';

export type SnapshotChange = { kind: SnapshotChangeKind; text: string };

const fig = (c: SnapshotClaim) =>
  c.value === null ? '' : ` ${c.value}${c.unit ? ' ' + c.unit : ''}`;

/** What changed in the live topic since the snapshot. `null` live = topic no longer exists. */
export function diffSnapshot(
  frozen: TopicSnapshotContent,
  live: TopicSnapshotContent | null,
): { changed: boolean; changes: SnapshotChange[] } {
  if (!live) {
    return {
      changed: true,
      changes: [
        {
          kind: 'topic_missing',
          text: 'The topic no longer exists in the current news; the snapshot stays valid.',
        },
      ],
    };
  }
  const changes: SnapshotChange[] = [];
  const reportIds = new Set(frozen.reports.map((r) => r.newsItemId));
  const liveReportIds = new Set(live.reports.map((r) => r.newsItemId));
  for (const r of live.reports)
    if (!reportIds.has(r.newsItemId))
      changes.push({ kind: 'report_added', text: `New report: “${r.title}” (${r.source})` });
  for (const r of frozen.reports)
    if (!liveReportIds.has(r.newsItemId))
      changes.push({ kind: 'report_removed', text: `Report no longer in topic: “${r.title}”` });

  const claims = new Map(frozen.claims.map((c) => [c.id, c]));
  const liveClaims = new Map(live.claims.map((c) => [c.id, c]));
  for (const c of live.claims) {
    const before = claims.get(c.id);
    if (!before) {
      changes.push({ kind: 'claim_added', text: `New claim: “${c.statement}” (${c.verdict})` });
      continue;
    }
    const diffs: string[] = [];
    if (before.statement !== c.statement) diffs.push('wording');
    if (before.value !== c.value || before.unit !== c.unit)
      diffs.push(`figure${fig(before)} →${fig(c)}`);
    if (before.status !== c.status) diffs.push(`status ${before.status} → ${c.status}`);
    if (before.verdict !== c.verdict) diffs.push(`review ${before.verdict} → ${c.verdict}`);
    if (before.activeEvidence !== c.activeEvidence)
      diffs.push(`evidence ${before.activeEvidence} → ${c.activeEvidence}`);
    if (before.observedAt !== c.observedAt || before.observedUntil !== c.observedUntil)
      diffs.push('observation period');
    if (diffs.length)
      changes.push({ kind: 'claim_changed', text: `“${c.statement}”: ${diffs.join(', ')}` });
  }
  for (const c of frozen.claims)
    if (!liveClaims.has(c.id))
      changes.push({ kind: 'claim_removed', text: `Claim removed: “${c.statement}”` });

  const facts = (s: TopicSnapshotContent) => s.brief.facts.map((f) => f.claimId).join(',');
  if (facts(frozen) !== facts(live))
    changes.push({
      kind: 'facts_changed',
      text: `Key facts of the brief changed (${frozen.brief.facts.length} → ${live.brief.facts.length})`,
    });
  if (frozen.dataStand.join('\n') !== live.dataStand.join('\n'))
    changes.push({ kind: 'data_stand_changed', text: 'Data-as-of lines changed' });
  return { changed: changes.length > 0, changes };
}
