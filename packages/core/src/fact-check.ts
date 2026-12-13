/**
 * Roadmap 118: ScriptFactCheck report. Compares the script with the claims of its frozen
 * brief: everything from the narration check (115) plus units, figures that differ for the
 * same claim, repeated statements, qualified claims without their caveat and claims without
 * a source. Every finding has a stable id so review decisions can be stored against it.
 */
import { checkNarration, numbersIn } from './narration.js';
import type { OutlineV1 } from './outline.js';
import type { ResearchBrief } from './research-brief.js';
import type { ScriptDocumentV1 } from './script-model.js';

export const FACT_CHECK_SCHEMA = 'script-fact-check.v1';
export const FACT_CHECK_VERSION = 'fact-check-118-v1';

export const factReviewDecisions = ['false_positive', 'will_fix', 'accepted'] as const;
export type FactReviewDecision = (typeof factReviewDecisions)[number];

type BriefLike = Pick<ResearchBrief, 'facts' | 'uncertainties'>;

/** Unit spellings → one canonical unit. */
const UNITS: [RegExp, string][] = [
  [/^(?:km\/h|kph|kmh|kilometres? (?:per|an) hour|kilometers? (?:per|an) hour)$/i, 'km/h'],
  [/^(?:mph|miles? (?:per|an) hour)$/i, 'mph'],
  [/^(?:kt|kts|knots?)$/i, 'kt'],
  [/^(?:m\/s|metres? per second|meters? per second)$/i, 'm/s'],
  [/^(?:mm|millimet(?:re|er)s?)$/i, 'mm'],
  [/^(?:cm|centimet(?:re|er)s?)$/i, 'cm'],
  [/^(?:km|kilomet(?:re|er)s?)$/i, 'km'],
  [/^(?:m|met(?:re|er)s?)$/i, 'm'],
  [/^(?:mi|miles?)$/i, 'mi'],
  [/^(?:°c|degrees? celsius|c)$/i, '°C'],
  [/^(?:°f|degrees? fahrenheit|f)$/i, '°F'],
  [/^(?:%|percent|per cent)$/i, '%'],
  [/^(?:hpa|mb|mbar|millibars?|hectopascals?)$/i, 'hPa'],
];
const UNIT_PATTERN =
  /(\d[\d,]*(?:\.\d+)?|(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|and)[\s-]*)+)\s*(km\/h|kph|kmh|mph|kts?|knots?|m\/s|°\s?[cf]|%|hpa|mbar|mb|millibars?|hectopascals?|(?:kilo|centi|milli)?met(?:re|er)s?(?: (?:per|an) (?:hour|second))?|km|cm|mm|miles?(?: (?:per|an) hour)?|mi|percent|per cent|degrees? (?:celsius|fahrenheit))\b/gi;

export function canonicalUnit(raw: string): string | null {
  const u = raw.trim().replace(/\s+/g, ' ');
  for (const [re, unit] of UNITS) if (re.test(u)) return unit;
  return null;
}

/** Number–unit pairs in a text, e.g. "100 km/h", "one hundred kilometres per hour". */
export function measuresIn(text: string): { value: number; unit: string }[] {
  const out: { value: number; unit: string }[] = [];
  for (const m of text.matchAll(UNIT_PATTERN)) {
    const unit = canonicalUnit(m[2]!.replace(/°\s/, '°'));
    const value = numbersIn(m[1]!)[0];
    if (unit && value !== undefined) out.push({ value, unit });
  }
  return out;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
const jaccard = (a: string[], b: string[]) => {
  const A = new Set(a);
  const B = new Set(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  return inter / Math.max(1, new Set([...A, ...B]).size);
};

export type FactFinding = {
  id: string;
  segmentId: string | null;
  sectionId: string | null;
  severity: 'issue' | 'warning';
  code: string;
  message: string;
  claimIds: string[];
};

export type FactReview = {
  findingId: string;
  decision: FactReviewDecision;
  note: string;
  reviewer: string;
  createdAt: string;
};

export type ScriptFactCheck = {
  schema: typeof FACT_CHECK_SCHEMA;
  version: typeof FACT_CHECK_VERSION;
  findings: (FactFinding & { review: FactReview | null; open: boolean })[];
  summary: { issues: number; warnings: number; openIssues: number; reviewed: number };
  /** True when no issue is open: every issue is fixed or reviewed as a false positive. */
  ok: boolean;
};

/** Stable 64-bit FNV-1a id (pure, no platform crypto needed in core). */
function fnv64(text: string) {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}
const findingId = (f: Omit<FactFinding, 'id'>) =>
  fnv64([f.code, f.segmentId ?? '', f.message].join('\u0000'));

export function factCheckScript(
  script: ScriptDocumentV1,
  brief: BriefLike,
  outline?: Pick<OutlineV1, 'chapters'> | null,
  reviews: FactReview[] = [],
): ScriptFactCheck {
  const raw: Omit<FactFinding, 'id'>[] = [];
  const segments = script.sections.flatMap((s) => s.segments.map((g) => ({ s, g })));

  // 1. Narration check (115): numbers, months, unknown claims, open questions, hype.
  const narration = checkNarration(script, brief, outline);
  for (const f of narration.findings) {
    const seg = segments.find((x) => x.g.id === f.segmentId)?.g;
    raw.push({
      segmentId: f.segmentId,
      sectionId: f.sectionId,
      severity: f.severity,
      code: f.code,
      message: f.message,
      claimIds: seg?.sourceRefs.map((r) => r.claimId) ?? [],
    });
  }

  const factOf = (id: string) => brief.facts.find((f) => f.claimId === id);
  const claimText = (id: string) => {
    const f = factOf(id);
    return f
      ? [f.statement, f.figure ?? ''].join(' ')
      : (brief.uncertainties.find((u) => u.claimId === id)?.text ?? '');
  };

  const perClaimFigures = new Map<string, { segmentId: string; value: number; unit: string }[]>();
  for (const { s, g } of segments) {
    const cited = g.sourceRefs.map((r) => r.claimId);
    const claimMeasures = cited.flatMap((c) => measuresIn(claimText(c)));
    // 2. Units: the number is in a cited claim, but with another unit.
    for (const m of measuresIn(g.text)) {
      const same = claimMeasures.filter((c) => c.value === m.value);
      if (same.length && !same.some((c) => c.unit === m.unit))
        raw.push({
          segmentId: g.id,
          sectionId: s.id,
          severity: 'issue',
          code: 'unit_mismatch',
          message: `${m.value} ${m.unit} — the cited claim says ${m.value} ${same[0]!.unit}.`,
          claimIds: cited,
        });
      for (const c of cited) {
        if (!claimMeasures.length) continue;
        const list = perClaimFigures.get(c) ?? [];
        list.push({ segmentId: g.id, ...m });
        perClaimFigures.set(c, list);
      }
    }
    // 3. Source gaps: a cited fact without any source, or only secondary sources.
    for (const c of cited) {
      const fact = factOf(c);
      if (!fact) continue;
      if (fact.sources.length === 0)
        raw.push({
          segmentId: g.id,
          sectionId: s.id,
          severity: 'issue',
          code: 'claim_without_source',
          message: `${c} has no source in the brief.`,
          claimIds: [c],
        });
      else if (!fact.sources.some((x) => x.kind === 'primary'))
        raw.push({
          segmentId: g.id,
          sectionId: s.id,
          severity: 'warning',
          code: 'no_primary_source',
          message: `${c} rests on secondary sources only.`,
          claimIds: [c],
        });
      // 4. A qualified claim must keep its caveat.
      if (fact.verdict === 'qualified' && fact.caveats.length) {
        const hedged =
          /\b(about|around|roughly|up to|at least|nearly|estimated|preliminary|may|might|could|according to|reported)\b/i.test(
            g.text,
          );
        if (!hedged)
          raw.push({
            segmentId: g.id,
            sectionId: s.id,
            severity: 'warning',
            code: 'qualified_without_caveat',
            message: `${c} is qualified (${fact.caveats[0]}); the text states it without restriction.`,
            claimIds: [c],
          });
      }
    }
  }

  // 5. Contradictions: one claim, same unit, different figures in different segments.
  for (const [claimId, list] of perClaimFigures) {
    const byUnit = new Map<string, Set<number>>();
    for (const x of list) byUnit.set(x.unit, (byUnit.get(x.unit) ?? new Set()).add(x.value));
    for (const [unit, values] of byUnit)
      if (values.size > 1)
        raw.push({
          segmentId: null,
          sectionId: null,
          severity: 'issue',
          code: 'inconsistent_figure',
          message: `${claimId} is given as ${[...values].join(' and ')} ${unit} in different places.`,
          claimIds: [claimId],
        });
  }

  // 6. Repetition: near-identical sentences or one claim carried by too many segments.
  for (let i = 0; i < segments.length; i++)
    for (let j = i + 1; j < segments.length; j++) {
      const a = norm(segments[i]!.g.text);
      const b = norm(segments[j]!.g.text);
      if (a.length >= 4 && jaccard(a, b) >= 0.8)
        raw.push({
          segmentId: segments[j]!.g.id,
          sectionId: segments[j]!.s.id,
          severity: 'warning',
          code: 'duplicate_statement',
          message: `Repeats ${segments[i]!.g.id} almost word for word.`,
          claimIds: [],
        });
    }
  const citations = new Map<string, number>();
  for (const { g } of segments)
    for (const r of g.sourceRefs) citations.set(r.claimId, (citations.get(r.claimId) ?? 0) + 1);
  for (const [claimId, n] of citations)
    if (n > 3)
      raw.push({
        segmentId: null,
        sectionId: null,
        severity: 'warning',
        code: 'claim_overused',
        message: `${claimId} is cited in ${n} segments; check for repetition.`,
        claimIds: [claimId],
      });

  // Merge with stored decisions (the latest per finding counts).
  const latest = new Map<string, FactReview>();
  for (const r of [...reviews].sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
    latest.set(r.findingId, r);
  const seen = new Set<string>();
  const findings = raw
    .map((f) => ({ ...f, id: findingId(f) }))
    .filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)))
    .map((f) => {
      const review = latest.get(f.id) ?? null;
      // An issue closes only as a false positive; "will_fix" keeps it open until the text changes.
      const open =
        f.severity === 'issue'
          ? review?.decision !== 'false_positive'
          : !(review && ['false_positive', 'accepted'].includes(review.decision));
      return { ...f, review, open };
    });
  const issues = findings.filter((f) => f.severity === 'issue');
  return {
    schema: FACT_CHECK_SCHEMA,
    version: FACT_CHECK_VERSION,
    findings,
    summary: {
      issues: issues.length,
      warnings: findings.length - issues.length,
      openIssues: issues.filter((f) => f.open).length,
      reviewed: findings.filter((f) => f.review).length,
    },
    ok: issues.every((f) => !f.open),
  };
}
