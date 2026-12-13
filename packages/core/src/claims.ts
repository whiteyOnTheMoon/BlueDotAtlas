/**
 * Roadmap 090: claims and evidence.
 *
 * Every concrete statement of a topic is a Claim: what is said, of which kind, its value and
 * unit for measurements, when the measured thing happened, its check status and confidence.
 * Evidence links a claim to a source with the exact place inside it (`locator`: section,
 * table, dataset field, page …), the publication date and whether it supports, qualifies or
 * contradicts the claim. Primary evidence is the data or the originator's own statement;
 * secondary evidence reports about it.
 *
 * Rule for acceptance: every key figure (measurements by default) has at least one supporting
 * primary evidence — or a visible uncertainty marker (status `uncertain`/`disputed` with a
 * note). A key figure can never be marked `supported` on secondary evidence alone.
 */
import { spectacularSignals } from './research-review.js';

export const claimKinds = ['measurement', 'event', 'attribution', 'context', 'forecast'] as const;
export const claimStatuses = [
  'unverified',
  'supported',
  'disputed',
  'refuted',
  'uncertain',
] as const;
export const claimConfidences = ['low', 'medium', 'high'] as const;
export const evidenceKinds = ['primary', 'secondary'] as const;
export const evidenceStances = ['supports', 'qualifies', 'contradicts'] as const;

export type ClaimKind = (typeof claimKinds)[number];
export type ClaimStatus = (typeof claimStatuses)[number];
export type ClaimConfidence = (typeof claimConfidences)[number];
export type EvidenceKind = (typeof evidenceKinds)[number];
export type EvidenceStance = (typeof evidenceStances)[number];

export const CLAIM_STATEMENT_MAX = 1000;
export const CLAIM_NOTE_MAX = 1000;
export const EVIDENCE_LOCATOR_MAX = 300;
export const EVIDENCE_EXCERPT_MAX = 500;

export type ClaimInput = {
  topicKey: string | null;
  projectId: string | null;
  statement: string;
  kind: ClaimKind;
  keyFigure: boolean;
  value: number | null;
  unit: string | null;
  /** When the measured or described thing happened (091 separates this from publication). */
  observedAt: string | null;
  /** Roadmap 091: end of the observation period (null = a single point in time). */
  observedUntil: string | null;
  status: ClaimStatus;
  confidence: ClaimConfidence;
  uncertaintyNote: string | null;
};

export type ClaimPatch = Partial<
  Pick<
    ClaimInput,
    | 'statement'
    | 'keyFigure'
    | 'value'
    | 'unit'
    | 'observedAt'
    | 'observedUntil'
    | 'status'
    | 'confidence'
    | 'uncertaintyNote'
  >
>;

export type EvidenceInput = {
  kind: EvidenceKind;
  stance: EvidenceStance;
  newsItemId: string | null;
  url: string;
  publisher: string;
  /** Exact place inside the source: section, paragraph, table, dataset field, page … */
  locator: string;
  excerpt: string | null;
  publishedAt: string | null;
  /** Roadmap 091: when the source was last revised. */
  updatedAt: string | null;
  /** Roadmap 091: the data status the source reflects ("data as of"). */
  dataAsOf: string | null;
  /** Roadmap 092: the figure this source itself reports, in the claim's unit. */
  reportedValue: number | null;
  note: string | null;
};

export type ClaimFieldError =
  | 'unknownField'
  | 'topicKey'
  | 'projectId'
  | 'statement'
  | 'kind'
  | 'keyFigure'
  | 'value'
  | 'unit'
  | 'observedAt'
  | 'observedUntil'
  | 'status'
  | 'confidence'
  | 'uncertaintyNote'
  | 'stance'
  | 'newsItemId'
  | 'url'
  | 'publisher'
  | 'locator'
  | 'excerpt'
  | 'publishedAt'
  | 'updatedAt'
  | 'dataAsOf'
  | 'reportedValue'
  | 'note'
  | 'withdrawn';

export class ClaimValidationError extends Error {
  constructor(readonly fields: ClaimFieldError[]) {
    super('Invalid claim or evidence: ' + fields.join(', '));
    this.name = 'ClaimValidationError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function text(value: unknown, max: number, { multiline = false } = {}) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || CONTROL.test(trimmed)) return null;
  if (!multiline && /[\r\n]/.test(trimmed)) return null;
  return trimmed;
}

function optionalText(value: unknown, max: number, opts?: { multiline?: boolean }) {
  if (value === null || value === undefined || value === '')
    return { ok: true as const, value: null };
  const t = text(value, max, opts);
  return t === null ? { ok: false as const } : { ok: true as const, value: t };
}

function isoDate(value: unknown) {
  if (value === null || value === undefined || value === '')
    return { ok: true as const, value: null };
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/.test(value)
  ) {
    return { ok: false as const };
  }
  const t = Date.parse(value.length === 10 ? value + 'T00:00:00Z' : value);
  if (!Number.isFinite(t) || t < Date.UTC(1800, 0, 1) || t > Date.UTC(2200, 0, 1))
    return { ok: false as const };
  return { ok: true as const, value: new Date(t).toISOString() };
}

function httpUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || CONTROL.test(value)) return null;
  const parsed = (() => {
    try {
      return new (
        globalThis as unknown as {
          URL: new (s: string) => {
            protocol: string;
            username: string;
            password: string;
            href: string;
          };
        }
      ).URL(value.trim());
    } catch {
      return null;
    }
  })();
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return null;
  if (parsed.username || parsed.password) return null;
  return parsed.href;
}

const CLAIM_FIELDS = [
  'topicKey',
  'projectId',
  'statement',
  'kind',
  'keyFigure',
  'value',
  'unit',
  'observedAt',
  'observedUntil',
  'status',
  'confidence',
  'uncertaintyNote',
] as const;
const PATCH_FIELDS = [
  'statement',
  'keyFigure',
  'value',
  'unit',
  'observedAt',
  'observedUntil',
  'status',
  'confidence',
  'uncertaintyNote',
] as const;
const EVIDENCE_FIELDS = [
  'kind',
  'stance',
  'newsItemId',
  'url',
  'publisher',
  'locator',
  'excerpt',
  'publishedAt',
  'updatedAt',
  'dataAsOf',
  'reportedValue',
  'note',
] as const;

function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ClaimValidationError(['unknownField']);
  return value as Record<string, unknown>;
}

function claimFields(input: Record<string, unknown>, allowed: readonly string[], patch: boolean) {
  const errors = new Set<ClaimFieldError>();
  for (const k of Object.keys(input)) if (!allowed.includes(k)) errors.add('unknownField');
  const has = (k: string) => Object.hasOwn(input, k);
  const out: Record<string, unknown> = {};
  if (has('statement') || !patch) {
    const s = text(input.statement, CLAIM_STATEMENT_MAX, { multiline: true });
    if (s) out.statement = s;
    else errors.add('statement');
  }
  if (has('value') || !patch) {
    const v = input.value;
    if (v === null || v === undefined) out.value = null;
    else if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e15) out.value = v;
    else errors.add('value');
  }
  if (has('unit') || !patch) {
    const u = optionalText(input.unit, 40);
    if (u.ok) out.unit = u.value;
    else errors.add('unit');
  }
  if (has('observedAt') || !patch) {
    const d = isoDate(input.observedAt);
    if (d.ok) out.observedAt = d.value;
    else errors.add('observedAt');
  }
  if (has('observedUntil') || !patch) {
    const d = isoDate(input.observedUntil);
    if (d.ok) out.observedUntil = d.value;
    else errors.add('observedUntil');
  }
  if (has('status') || !patch) {
    const s = input.status ?? (patch ? undefined : 'unverified');
    if ((claimStatuses as readonly unknown[]).includes(s)) out.status = s;
    else errors.add('status');
  }
  if (has('confidence') || !patch) {
    const c = input.confidence ?? (patch ? undefined : 'low');
    if ((claimConfidences as readonly unknown[]).includes(c)) out.confidence = c;
    else errors.add('confidence');
  }
  if (has('uncertaintyNote') || !patch) {
    const n = optionalText(input.uncertaintyNote, CLAIM_NOTE_MAX, { multiline: true });
    if (n.ok) out.uncertaintyNote = n.value;
    else errors.add('uncertaintyNote');
  }
  if (has('keyFigure')) {
    if (typeof input.keyFigure === 'boolean') out.keyFigure = input.keyFigure;
    else errors.add('keyFigure');
  }
  return { out, errors };
}

/** Roadmap 091: a period needs a start and must not end before it starts. */
export function periodInOrder(claim: { observedAt?: unknown; observedUntil?: unknown }) {
  if (claim.observedUntil === null || claim.observedUntil === undefined) return true;
  if (typeof claim.observedAt !== 'string' || typeof claim.observedUntil !== 'string') return false;
  return Date.parse(claim.observedUntil) >= Date.parse(claim.observedAt);
}

export function parseClaimInput(value: unknown): ClaimInput {
  const input = object(value);
  const { out, errors } = claimFields(input, CLAIM_FIELDS, false);
  if ((claimKinds as readonly unknown[]).includes(input.kind)) out.kind = input.kind;
  else errors.add('kind');
  const topic = input.topicKey;
  if (topic === null || topic === undefined) out.topicKey = null;
  else if (typeof topic === 'string' && /^c-[0-9a-f-]{36}$/.test(topic)) out.topicKey = topic;
  else errors.add('topicKey');
  const project = input.projectId;
  if (project === null || project === undefined) out.projectId = null;
  else if (typeof project === 'string' && UUID.test(project)) out.projectId = project.toLowerCase();
  else errors.add('projectId');
  if (
    out.topicKey === null &&
    out.projectId === null &&
    !errors.has('topicKey') &&
    !errors.has('projectId')
  ) {
    errors.add('topicKey');
  }
  // Measurements are key figures unless explicitly marked otherwise.
  if (!Object.hasOwn(out, 'keyFigure')) out.keyFigure = out.kind === 'measurement';
  if (out.kind === 'measurement' && out.value === null && !errors.has('value')) errors.add('value');
  if (!periodInOrder(out)) errors.add('observedUntil');
  if (errors.size) throw new ClaimValidationError([...errors]);
  return out as ClaimInput;
}

export function parseClaimPatch(value: unknown): ClaimPatch {
  const input = object(value);
  const { out, errors } = claimFields(input, PATCH_FIELDS, true);
  if (!Object.keys(input).length) errors.add('unknownField');
  if (errors.size) throw new ClaimValidationError([...errors]);
  return out as ClaimPatch;
}

export function parseEvidenceInput(value: unknown): EvidenceInput {
  const input = object(value);
  const errors = new Set<ClaimFieldError>();
  for (const k of Object.keys(input))
    if (!(EVIDENCE_FIELDS as readonly string[]).includes(k)) errors.add('unknownField');
  const out: Partial<EvidenceInput> = {};
  if ((evidenceKinds as readonly unknown[]).includes(input.kind))
    out.kind = input.kind as EvidenceKind;
  else errors.add('kind');
  const stance = input.stance ?? 'supports';
  if ((evidenceStances as readonly unknown[]).includes(stance))
    out.stance = stance as EvidenceStance;
  else errors.add('stance');
  const item = input.newsItemId;
  if (item === null || item === undefined) out.newsItemId = null;
  else if (typeof item === 'string' && UUID.test(item)) out.newsItemId = item.toLowerCase();
  else errors.add('newsItemId');
  const url = httpUrl(input.url);
  if (url) out.url = url;
  else errors.add('url');
  const publisher = text(input.publisher, 200);
  if (publisher) out.publisher = publisher;
  else errors.add('publisher');
  const locator = text(input.locator, EVIDENCE_LOCATOR_MAX);
  if (locator) out.locator = locator;
  else errors.add('locator');
  const excerpt = optionalText(input.excerpt, EVIDENCE_EXCERPT_MAX, { multiline: true });
  if (excerpt.ok) out.excerpt = excerpt.value;
  else errors.add('excerpt');
  const published = isoDate(input.publishedAt);
  if (published.ok) out.publishedAt = published.value;
  else errors.add('publishedAt');
  const updated = isoDate(input.updatedAt);
  if (updated.ok) out.updatedAt = updated.value;
  else errors.add('updatedAt');
  const asOf = isoDate(input.dataAsOf);
  if (asOf.ok) out.dataAsOf = asOf.value;
  else errors.add('dataAsOf');
  const reported = input.reportedValue;
  if (reported === null || reported === undefined) out.reportedValue = null;
  else if (typeof reported === 'number' && Number.isFinite(reported)) out.reportedValue = reported;
  else errors.add('reportedValue');
  const note = optionalText(input.note, CLAIM_NOTE_MAX, { multiline: true });
  if (note.ok) out.note = note.value;
  else errors.add('note');
  if (errors.size) throw new ClaimValidationError([...errors]);
  return out as EvidenceInput;
}

export type EvidenceLike = { kind: EvidenceKind; stance: EvidenceStance; withdrawn?: boolean };
export type ClaimLike = Pick<ClaimInput, 'keyFigure' | 'status' | 'uncertaintyNote'> & {
  /** Roadmap 092: spectacular wording needs primary evidence before "supported". */
  statement?: string;
};

/** What the UI shows next to a claim. */
export type ClaimMarker =
  'primary_backed' | 'secondary_only' | 'uncertain' | 'contradicted' | 'needs_evidence';

export type ClaimIssue =
  | 'key_figure_without_primary'
  | 'contradicted'
  | 'uncertain_without_note'
  | 'supported_without_evidence'
  | 'refuted_without_contradiction'
  | 'spectacular_without_primary';

export type ClaimAssessment = {
  marker: ClaimMarker;
  primarySupport: number;
  secondarySupport: number;
  contradictions: number;
  issues: ClaimIssue[];
  /** Key figures only: primary evidence or a visible uncertainty marker. */
  meetsEvidenceRule: boolean;
};

export function assessClaim(claim: ClaimLike, evidence: EvidenceLike[]): ClaimAssessment {
  const active = evidence.filter((e) => !e.withdrawn);
  const primarySupport = active.filter(
    (e) => e.kind === 'primary' && e.stance === 'supports',
  ).length;
  const secondarySupport = active.filter(
    (e) => e.kind === 'secondary' && e.stance === 'supports',
  ).length;
  const contradictions = active.filter((e) => e.stance === 'contradicts').length;
  const markedUncertain =
    (claim.status === 'uncertain' || claim.status === 'disputed') && !!claim.uncertaintyNote;
  const issues: ClaimIssue[] = [];
  if (claim.keyFigure && primarySupport === 0 && !markedUncertain)
    issues.push('key_figure_without_primary');
  if (contradictions > 0 && claim.status !== 'disputed' && claim.status !== 'refuted')
    issues.push('contradicted');
  if ((claim.status === 'uncertain' || claim.status === 'disputed') && !claim.uncertaintyNote) {
    issues.push('uncertain_without_note');
  }
  if (claim.status === 'supported' && primarySupport + secondarySupport === 0)
    issues.push('supported_without_evidence');
  if (claim.status === 'refuted' && contradictions === 0)
    issues.push('refuted_without_contradiction');
  const marker: ClaimMarker =
    contradictions > 0 && claim.status !== 'refuted'
      ? markedUncertain
        ? 'uncertain'
        : 'contradicted'
      : markedUncertain
        ? 'uncertain'
        : primarySupport > 0
          ? 'primary_backed'
          : secondarySupport > 0
            ? 'secondary_only'
            : 'needs_evidence';
  return {
    marker,
    primarySupport,
    secondarySupport,
    contradictions,
    issues,
    meetsEvidenceRule: !claim.keyFigure || primarySupport > 0 || markedUncertain,
  };
}

/** Errors that block a status change (the service answers 409 with these). */
export function statusChangeProblems(claim: ClaimLike, evidence: EvidenceLike[]): ClaimIssue[] {
  const a = assessClaim(claim, evidence);
  const blocking: ClaimIssue[] = [];
  if (claim.status === 'supported') {
    if (a.primarySupport + a.secondarySupport === 0) blocking.push('supported_without_evidence');
    else if (claim.keyFigure && a.primarySupport === 0) blocking.push('key_figure_without_primary');
    // Roadmap 092: an extraordinary statement is never accepted on secondary reports alone.
    if (claim.statement && a.primarySupport === 0 && spectacularSignals(claim.statement).length)
      blocking.push('spectacular_without_primary');
  }
  if ((claim.status === 'uncertain' || claim.status === 'disputed') && !claim.uncertaintyNote) {
    blocking.push('uncertain_without_note');
  }
  if (claim.status === 'refuted' && a.contradictions === 0)
    blocking.push('refuted_without_contradiction');
  return blocking;
}

/** Topic readiness: every key figure is primary-backed or visibly uncertain. */
export function evidenceReadiness(
  claims: { id: string; keyFigure: boolean; assessment: ClaimAssessment }[],
) {
  const missing = claims
    .filter((c) => c.keyFigure && !c.assessment.meetsEvidenceRule)
    .map((c) => c.id);
  return {
    keyFigures: claims.filter((c) => c.keyFigure).length,
    ready: missing.length === 0,
    missing,
  };
}
