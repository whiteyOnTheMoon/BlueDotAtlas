/**
 * Roadmap 092: research review. Every claim gets one of four labels —
 * confirmed, qualified, unclear or blocked — with the reasons, the figures each source
 * reports and how far they differ. A spectacular statement without primary evidence is
 * never confirmed: it is blocked until a primary source backs it, and needs two
 * independent supporting publishers before it can be confirmed.
 *
 * The review is a reading aid for the editor, computed on read; it never changes the
 * stored status by itself.
 */
import type { ClaimConfidence, ClaimStatus, EvidenceKind, EvidenceStance } from './claims.js';

export const RESEARCH_REVIEW_VERSION = 'review-092-v2';

export const reviewVerdicts = ['confirmed', 'qualified', 'unclear', 'blocked'] as const;
export type ReviewVerdict = (typeof reviewVerdicts)[number];

export const VERDICT_LABELS_DE: Record<ReviewVerdict, string> = {
  confirmed: 'bestätigt',
  qualified: 'eingeschränkt',
  unclear: 'unklar',
  blocked: 'blockiert',
};

/** Relative spread between reported figures above which they count as differing. */
export const FIGURE_SPREAD_LIMIT = 0.05;

export type ReviewReasonCode =
  // blocked
  | 'refuted'
  | 'spectacular_without_primary'
  | 'key_figure_without_primary'
  | 'unresolved_contradiction'
  // unclear
  | 'not_reviewed'
  | 'marked_uncertain'
  | 'no_supporting_evidence'
  | 'secondary_only'
  // qualified
  | 'disputed'
  | 'contradicting_source'
  | 'qualifying_source'
  | 'figures_differ'
  | 'low_confidence'
  | 'spectacular_single_source'
  // confirmed
  | 'primary_backed';

export type ReviewReason = { code: ReviewReasonCode; detail: string };

export type ReviewClaim = {
  statement: string;
  keyFigure: boolean;
  value: number | null;
  unit: string | null;
  status: ClaimStatus;
  confidence: ClaimConfidence;
  uncertaintyNote: string | null;
};

export type ReviewEvidence = {
  kind: EvidenceKind;
  stance: EvidenceStance;
  publisher: string;
  /** The figure this source itself reports (092), in the claim's unit. */
  reportedValue?: number | null;
  withdrawn?: boolean;
};

export type ReportedFigure = {
  publisher: string;
  value: number;
  kind: EvidenceKind | 'claim';
  stance: EvidenceStance | 'claim';
};

export type ClaimReview = {
  version: string;
  verdict: ReviewVerdict;
  label: string;
  reasons: ReviewReason[];
  /** Words that make the statement spectacular (record, unprecedented, …). */
  spectacular: string[];
  /** Distinct publishers among active supporting evidence. */
  independentSupport: number;
  figures: ReportedFigure[];
  spread: { min: number; max: number; relative: number } | null;
  /** One English line per differing figure, for the research brief and the script notes. */
  differences: string[];
};

/**
 * Wording that turns an ordinary statement into an extraordinary one. Matching is on whole
 * words, case-insensitive. Kept short and explainable on purpose; extend at review time.
 */
const SPECTACULAR_PATTERNS: [string, RegExp][] = [
  ['record', /\brecord(?:s|-breaking|-setting)?\b/i],
  ['unprecedented', /\bunprecedented\b/i],
  ['never before', /\bnever (?:before|seen|recorded|observed)\b/i],
  ['first time', /\bfirst time\b|\bfor the first time\b/i],
  [
    'ever',
    /\b(?:largest|biggest|strongest|hottest|coldest|wettest|driest|deepest|highest|lowest|fastest|worst|most \w+)(?: \w+){0,2} ever\b/i,
  ],
  ['on record', /\bon record\b|\ball[- ]time\b/i],
  ['in history', /\bin (?:recorded |human )?history\b/i],
  ['catastrophic', /\bcatastroph(?:e|ic)\b|\bapocalyp\w*\b/i],
  ['collapse', /\bcollaps(?:e|ed|ing)\b/i],
  ['irreversible', /\birreversible\b|\bpoint of no return\b|\btipping point\b/i],
  [
    'multiplier',
    /\b(?:\d+|ten|hundred|thousand)[- ]?(?:fold|times (?:more|higher|faster|larger))\b/i,
  ],
  ['extinction', /\bextinct(?:ion)?\b/i],
];

export function spectacularSignals(statement: string): string[] {
  return SPECTACULAR_PATTERNS.filter(([, re]) => re.test(statement)).map(([name]) => name);
}

const norm = (publisher: string) => publisher.trim().toLowerCase().replace(/\s+/g, ' ');

function fmt(value: number, unit: string | null) {
  const n = Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)));
  return unit ? `${n} ${unit}` : n;
}

export function reviewClaim(claim: ReviewClaim, evidence: ReviewEvidence[]): ClaimReview {
  const active = evidence.filter((e) => !e.withdrawn);
  const supporting = active.filter((e) => e.stance === 'supports');
  const primarySupport = supporting.filter((e) => e.kind === 'primary').length;
  const contradicting = active.filter((e) => e.stance === 'contradicts');
  const qualifying = active.filter((e) => e.stance === 'qualifies');
  const independentSupport = new Set(supporting.map((e) => norm(e.publisher))).size;
  const spectacular = spectacularSignals(claim.statement);
  const markedUncertain =
    (claim.status === 'uncertain' || claim.status === 'disputed') && !!claim.uncertaintyNote;

  const figures: ReportedFigure[] = [];
  if (claim.value !== null)
    figures.push({ publisher: 'claim', value: claim.value, kind: 'claim', stance: 'claim' });
  for (const e of active) {
    if (typeof e.reportedValue === 'number' && Number.isFinite(e.reportedValue)) {
      figures.push({
        publisher: e.publisher,
        value: e.reportedValue,
        kind: e.kind,
        stance: e.stance,
      });
    }
  }
  let spread: ClaimReview['spread'] = null;
  const differences: string[] = [];
  if (figures.length >= 2) {
    const values = figures.map((f) => f.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const scale = Math.max(Math.abs(min), Math.abs(max));
    const relative = scale === 0 ? 0 : (max - min) / scale;
    spread = { min, max, relative: Math.round(relative * 1000) / 1000 };
    if (relative > FIGURE_SPREAD_LIMIT) {
      const base = claim.value ?? figures[0]!.value;
      for (const f of figures) {
        if (f.kind === 'claim' || f.value === base) continue;
        differences.push(
          `${f.publisher} (${f.kind}) reports ${fmt(f.value, claim.unit)}, the claim uses ${fmt(base, claim.unit)}`,
        );
      }
    }
  }

  const blocked: ReviewReason[] = [];
  const unclear: ReviewReason[] = [];
  const qualified: ReviewReason[] = [];

  if (claim.status === 'refuted')
    blocked.push({ code: 'refuted', detail: `${contradicting.length} contradicting source(s)` });
  if (spectacular.length && primarySupport === 0) {
    blocked.push({
      code: 'spectacular_without_primary',
      detail: `extraordinary wording (${spectacular.join(', ')}) without primary evidence`,
    });
  }
  if (claim.keyFigure && primarySupport === 0 && !markedUncertain) {
    blocked.push({
      code: 'key_figure_without_primary',
      detail: 'key figure without primary evidence or uncertainty marker',
    });
  }
  if (contradicting.length && !markedUncertain && claim.status !== 'refuted') {
    blocked.push({
      code: 'unresolved_contradiction',
      detail: `contradicted by ${contradicting.map((e) => e.publisher).join(', ')} and not marked disputed`,
    });
  }

  if (claim.status === 'unverified')
    unclear.push({ code: 'not_reviewed', detail: 'status unverified' });
  if (claim.status === 'uncertain')
    unclear.push({ code: 'marked_uncertain', detail: claim.uncertaintyNote ?? 'marked uncertain' });
  if (!supporting.length)
    unclear.push({ code: 'no_supporting_evidence', detail: 'no supporting source' });
  else if (primarySupport === 0)
    unclear.push({
      code: 'secondary_only',
      detail: `${supporting.length} secondary source(s), no primary`,
    });

  if (claim.status === 'disputed')
    qualified.push({ code: 'disputed', detail: claim.uncertaintyNote ?? 'marked disputed' });
  if (contradicting.length && markedUncertain) {
    qualified.push({
      code: 'contradicting_source',
      detail: `${supporting.length} supporting, ${contradicting.length} contradicting (${contradicting.map((e) => e.publisher).join(', ')})`,
    });
  }
  if (qualifying.length) {
    qualified.push({
      code: 'qualifying_source',
      detail: `qualified by ${qualifying.map((e) => e.publisher).join(', ')}`,
    });
  }
  if (differences.length) {
    qualified.push({
      code: 'figures_differ',
      detail: `figures range ${fmt(spread!.min, claim.unit)}–${fmt(spread!.max, claim.unit)} (${Math.round(spread!.relative * 100)} %)`,
    });
  }
  if (claim.confidence === 'low' && claim.status === 'supported')
    qualified.push({ code: 'low_confidence', detail: 'editor confidence low' });
  if (spectacular.length && primarySupport > 0 && independentSupport < 2) {
    qualified.push({
      code: 'spectacular_single_source',
      detail: 'extraordinary claim backed by one publisher only; needs a second independent source',
    });
  }

  const [verdict, reasons]: [ReviewVerdict, ReviewReason[]] = blocked.length
    ? ['blocked', blocked]
    : unclear.length
      ? ['unclear', unclear]
      : qualified.length
        ? ['qualified', qualified]
        : claim.status === 'supported'
          ? [
              'confirmed',
              [
                {
                  code: 'primary_backed',
                  detail: `${primarySupport} primary, ${independentSupport} publisher(s)`,
                },
              ],
            ]
          : ['unclear', [{ code: 'not_reviewed', detail: `status ${claim.status}` }]];

  return {
    version: RESEARCH_REVIEW_VERSION,
    verdict,
    label: VERDICT_LABELS_DE[verdict],
    reasons,
    spectacular,
    independentSupport,
    figures,
    spread,
    differences,
  };
}

/** Topic summary: how many claims per label, and which are blocked. */
export function reviewSummary(claims: { id: string; review: ClaimReview }[]) {
  const counts: Record<ReviewVerdict, number> = {
    confirmed: 0,
    qualified: 0,
    unclear: 0,
    blocked: 0,
  };
  for (const c of claims) counts[c.review.verdict]++;
  return {
    version: RESEARCH_REVIEW_VERSION,
    counts,
    blocked: claims.filter((c) => c.review.verdict === 'blocked').map((c) => c.id),
    withDifferences: claims.filter((c) => c.review.differences.length > 0).map((c) => c.id),
  };
}
