/**
 * Roadmap 094: Discover Topics (studio step 3). A traffic light per topic and a side-by-side
 * comparison, both derived from the scorecard (089), the independence report (087) and the
 * taxonomy (088). The light is an editorial aid like the scorecard: never a truth rating.
 */
import type { Scorecard } from './scorecard.js';
import { TOPIC_CATEGORIES, type TopicCategory } from './taxonomy.js';

export const DISCOVER_VERSION = 'discover-094-v1';

export type TrafficLight = 'green' | 'amber' | 'red';

export const TRAFFIC_LIGHT_LABELS: Record<TrafficLight, string> = {
  green: 'Go',
  amber: 'Check first',
  red: 'Not yet',
};

/** Warnings that make a topic unsuitable until more is known. */
const STOP_WARNINGS = new Set(['single_origin']);

export function trafficLight(scorecard: Pick<Scorecard, 'recommendation' | 'warnings'>): {
  light: TrafficLight;
  label: string;
  reasons: string[];
} {
  const stop = scorecard.warnings.filter((w) => STOP_WARNINGS.has(w.code));
  const other = scorecard.warnings.filter(
    (w) => !STOP_WARNINGS.has(w.code) && w.severity !== 'info',
  );
  let light: TrafficLight;
  const reasons: string[] = [];
  if (scorecard.recommendation === 'weak' || stop.length) {
    light = 'red';
    if (scorecard.recommendation === 'weak') reasons.push('weak suitability score');
    reasons.push(...stop.map((w) => w.message));
  } else if (scorecard.recommendation === 'possible' || other.length) {
    light = 'amber';
    if (scorecard.recommendation === 'possible') reasons.push('suitability only "possible"');
    reasons.push(...other.map((w) => w.message));
  } else {
    light = 'green';
    reasons.push('strong suitability, no open warning');
  }
  return { light, label: TRAFFIC_LIGHT_LABELS[light], reasons };
}

export type CompareTopic = {
  key: string;
  label: string;
  itemCount: number;
  independentOrigins: number;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  taxonomy: { primaryCategory: TopicCategory | null; places: { label: string }[] };
  scorecard: Scorecard;
  originators: string[];
};

export const COMPARE_MAX = 3;

/** Rows of a comparison table; `best` marks the column(s) with the highest value, if any. */
export function compareTopics(topics: CompareTopic[]) {
  const t = topics.slice(0, COMPARE_MAX);
  const row = (label: string, values: (string | number)[], higherIsBetter = false) => {
    let best: number[] = [];
    if (higherIsBetter && values.every((v) => typeof v === 'number') && values.length > 1) {
      const max = Math.max(...(values as number[]));
      if ((values as number[]).some((v) => v !== max))
        best = values.flatMap((v, i) => (v === max ? [i] : []));
    }
    return { label, values: values.map(String), best };
  };
  const criteria = t[0]?.scorecard.criteria.map((c) => c.id) ?? [];
  return {
    version: DISCOVER_VERSION,
    keys: t.map((x) => x.key),
    rows: [
      row(
        'Suitability (0–100)',
        t.map((x) => x.scorecard.overall),
        true,
      ),
      row(
        'Traffic light',
        t.map((x) => trafficLight(x.scorecard).label),
      ),
      row(
        'Category',
        t.map((x) =>
          x.taxonomy.primaryCategory ? TOPIC_CATEGORIES[x.taxonomy.primaryCategory].label : '–',
        ),
      ),
      row(
        'Place',
        t.map((x) => x.taxonomy.places[0]?.label ?? '–'),
      ),
      row(
        'Reports',
        t.map((x) => x.itemCount),
        true,
      ),
      row(
        'Independent origins',
        t.map((x) => x.independentOrigins),
        true,
      ),
      row(
        'Source families',
        t.map((x) => (x.originators.length ? x.originators.join(', ') : 'none identified')),
      ),
      row(
        'Latest report',
        t.map((x) => x.lastPublishedAt?.slice(0, 10) ?? '–'),
      ),
      ...criteria.map((id) => {
        const label = t[0]!.scorecard.criteria.find((c) => c.id === id)!.label;
        // Ethical sensitivity is a care marker: higher is not better.
        return row(
          label,
          t.map((x) => x.scorecard.criteria.find((c) => c.id === id)?.value ?? 0),
          id !== 'sensitivity',
        );
      }),
      row(
        'Warnings',
        t.map((x) => x.scorecard.warnings.map((w) => w.code).join(', ') || 'none'),
      ),
    ],
  };
}

/**
 * Source families of a topic: one per independent origin (087), named by its institution
 * when known (NASA, NOAA …), else by the source of its canonical report.
 */
export function sourceFamilies(topic: {
  independence: { origins: { canonicalId: string; originator: string | null }[] };
  members: { newsItemId: string; sourceName: string }[];
}): string[] {
  const names = topic.independence.origins.map((o) =>
    o.originator
      ? o.originator.toUpperCase()
      : (topic.members.find((m) => m.newsItemId === o.canonicalId)?.sourceName ?? 'unknown'),
  );
  return [...new Set(names)];
}
