/**
 * Roadmap 091: research date rules.
 *
 * Three dates are kept apart for every claim:
 * - observation period: when the measured thing happened (`observedAt` … `observedUntil`),
 * - publication: when a source first published it (evidence `publishedAt`),
 * - update / data status: when a source or dataset was last revised (`updatedAt`, `dataAsOf`).
 *
 * The timing class decides how the script may talk about a claim: only a recent observation
 * may be called "new"; an older measurement series stays an older series even if it was
 * published yesterday. `dataStand` gives the "data as of" lines for script and end credits.
 */

export const RESEARCH_DATES_VERSION = 'dates-091-v1';

export const timingClasses = [
  'new_observation',
  'recent_observation',
  'archival_series',
  'forecast',
  'undated',
] as const;
export type TimingClass = (typeof timingClasses)[number];

export type TimingClaim = {
  kind: string;
  observedAt: string | null;
  observedUntil?: string | null;
};

export type TimingEvidence = {
  publisher?: string;
  publishedAt: string | null;
  updatedAt?: string | null;
  dataAsOf?: string | null;
  withdrawn?: boolean;
};

export type TimingWarning =
  | 'missing_observation_date'
  | 'old_data_newly_published'
  | 'publication_before_observation'
  | 'updated_after_publication'
  | 'no_publication_date';

export type ClaimTiming = {
  version: string;
  observation: { start: string | null; end: string | null };
  firstPublishedAt: string | null;
  lastUpdatedAt: string | null;
  dataAsOf: string | null;
  /** Days between the end of the observation and the first publication. */
  publicationLagDays: number | null;
  /** Days between the end of the observation and now. */
  observationAgeDays: number | null;
  timing: TimingClass;
  warnings: TimingWarning[];
  /** How a script may refer to the claim's date (English; the narrator script is English). */
  scriptPhrase: string;
};

/** Observation ended at most this many days ago: may be called a new observation. */
export const NEW_OBSERVATION_DAYS = 14;
/** …and was published within this many days after it ended. */
export const NEW_PUBLICATION_LAG_DAYS = 30;
/** Up to this age an observation is "recent"; older ones are archival series. */
export const RECENT_OBSERVATION_DAYS = 365;

const DAY = 86_400_000;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const ms = (value: string | null | undefined) => {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
};
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

/** "28 October 2026" (UTC). */
export function formatDay(value: string | number) {
  const d = new Date(value);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function period(start: number, end: number) {
  const a = new Date(start);
  const b = new Date(end);
  if (end - start < DAY) return formatDay(start);
  if (a.getUTCFullYear() !== b.getUTCFullYear())
    return `${a.getUTCFullYear()}–${b.getUTCFullYear()}`;
  if (a.getUTCMonth() !== b.getUTCMonth()) {
    return `${MONTHS[a.getUTCMonth()]}–${MONTHS[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  }
  return `${a.getUTCDate()}–${formatDay(end)}`;
}

export function claimTiming(
  claim: TimingClaim,
  evidence: TimingEvidence[],
  now = new Date(),
): ClaimTiming {
  const active = evidence.filter((e) => !e.withdrawn);
  const start = ms(claim.observedAt);
  const endRaw = ms(claim.observedUntil);
  const end = endRaw ?? start;
  const published = active.map((e) => ms(e.publishedAt)).filter((t): t is number => t !== null);
  const updated = active.map((e) => ms(e.updatedAt)).filter((t): t is number => t !== null);
  const asOf = active.map((e) => ms(e.dataAsOf)).filter((t): t is number => t !== null);
  const firstPublished = published.length ? Math.min(...published) : null;
  const lastUpdated = updated.length ? Math.max(...updated) : null;
  const dataAsOf = asOf.length ? Math.max(...asOf) : null;
  const warnings: TimingWarning[] = [];

  const lag =
    end !== null && firstPublished !== null ? Math.round((firstPublished - end) / DAY) : null;
  const age = end !== null ? Math.round((now.getTime() - end) / DAY) : null;

  let timing: TimingClass;
  if (claim.kind === 'forecast') timing = 'forecast';
  else if (end === null) timing = 'undated';
  else if (age! <= NEW_OBSERVATION_DAYS && (lag === null || lag <= NEW_PUBLICATION_LAG_DAYS))
    timing = 'new_observation';
  else if (age! <= RECENT_OBSERVATION_DAYS) timing = 'recent_observation';
  else timing = 'archival_series';

  if (end === null && claim.kind === 'measurement') warnings.push('missing_observation_date');
  if (
    lag !== null &&
    lag > NEW_PUBLICATION_LAG_DAYS &&
    firstPublished !== null &&
    now.getTime() - firstPublished <= 30 * DAY
  ) {
    warnings.push('old_data_newly_published');
  }
  if (
    start !== null &&
    firstPublished !== null &&
    firstPublished < start - DAY &&
    claim.kind !== 'forecast'
  ) {
    warnings.push('publication_before_observation');
  }
  if (lastUpdated !== null && firstPublished !== null && lastUpdated > firstPublished + DAY) {
    warnings.push('updated_after_publication');
  }
  if (!published.length) warnings.push('no_publication_date');

  const when =
    start !== null && end !== null ? period(Math.min(start, end), Math.max(start, end)) : null;
  const scriptPhrase =
    timing === 'forecast'
      ? `forecast${firstPublished !== null ? ' issued ' + formatDay(firstPublished) : ''}${when ? ' for ' + when : ''}`
      : timing === 'undated'
        ? 'date of observation unknown — do not present as current'
        : timing === 'new_observation'
          ? `observed ${when}`
          : timing === 'recent_observation'
            ? `measured ${when}${lag !== null && lag > NEW_PUBLICATION_LAG_DAYS ? ', published ' + formatDay(firstPublished!) : ''}`
            : `older measurement series (${when})${firstPublished !== null ? ', published ' + formatDay(firstPublished) : ''} — not a new observation`;

  return {
    version: RESEARCH_DATES_VERSION,
    observation: { start: iso(start), end: iso(end) },
    firstPublishedAt: iso(firstPublished),
    lastUpdatedAt: iso(lastUpdated),
    dataAsOf: iso(dataAsOf),
    publicationLagDays: lag,
    observationAgeDays: age,
    timing,
    warnings,
    scriptPhrase,
  };
}

export type DataStand = {
  /** Latest date any used source or dataset reflects. */
  asOf: string | null;
  /** One line per publisher, for script notes and end credits. */
  lines: string[];
};

/** "Data as of" summary over the active evidence of a topic's claims. */
export function dataStand(evidence: TimingEvidence[]): DataStand {
  const byPublisher = new Map<string, number>();
  for (const e of evidence) {
    if (e.withdrawn || !e.publisher) continue;
    const t = ms(e.dataAsOf) ?? ms(e.updatedAt) ?? ms(e.publishedAt);
    if (t === null) continue;
    byPublisher.set(e.publisher, Math.max(byPublisher.get(e.publisher) ?? 0, t));
  }
  const rows = [...byPublisher.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const latest = rows.length ? Math.max(...rows.map(([, t]) => t)) : null;
  return {
    asOf: iso(latest),
    lines: rows.map(([publisher, t]) => `${publisher} — data as of ${formatDay(t)}`),
  };
}
