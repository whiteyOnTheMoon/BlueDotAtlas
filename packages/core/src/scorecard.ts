/**
 * Roadmap 089: topic scorecard — is this event a good 8–10 minute film?
 *
 * Six criteria, each 0–100 with the reasons behind the number. Five are weighted into an
 * overall value; ethical sensitivity is not a quality and does not add points — it lowers the
 * overall value and always produces warnings. The score supports an editorial decision; it is
 * not a measure of truth, importance or accuracy, and the scorecard says so.
 */

import { EVENT_TYPES, INSTITUTIONS } from './clustering.js';
import { TOPIC_CATEGORIES, type TopicCategory } from './taxonomy.js';

export const SCORECARD_VERSION = 'scorecard-089-v1';

export const SCORECARD_DISCLAIMER =
  'This score supports an editorial decision. It is not a measure of truth, accuracy or importance; every claim still needs evidence (090).';

export const SCORE_CRITERIA = {
  novelty: { label: 'Novelty', de: 'Neuigkeit', weight: 0.15 },
  explanatory: {
    label: 'Scientific explanatory value',
    de: 'Wissenschaftlicher Erklärwert',
    weight: 0.25,
  },
  data: { label: 'Available data', de: 'Verfügbare Daten', weight: 0.2 },
  visual: { label: 'Visualisability', de: 'Visualisierbarkeit', weight: 0.15 },
  sources: { label: 'Source situation', de: 'Quellenlage', weight: 0.25 },
  sensitivity: { label: 'Ethical sensitivity', de: 'Ethische Sensibilität', weight: 0 },
} as const;

export type ScoreCriterion = keyof typeof SCORE_CRITERIA;

export type ScorecardInput = {
  eventType: string | null;
  namedEvent: string | null;
  categories: TopicCategory[];
  institutions: string[];
  hasMapPoint: boolean;
  placeCount: number;
  itemCount: number;
  independentOrigins: number;
  /** Origins whose originator is a scientific institution (NASA, NOAA, USGS, …). */
  primaryOrigins: number;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  texts: string[];
  now?: Date;
};

export type CriterionScore = {
  id: ScoreCriterion;
  label: string;
  value: number;
  weight: number;
  reasons: string[];
};

export type Warning = { code: string; severity: 'info' | 'caution' | 'serious'; message: string };

export type Scorecard = {
  version: string;
  overall: number;
  recommendation: 'strong' | 'possible' | 'weak';
  criteria: CriterionScore[];
  warnings: Warning[];
  /** Open datasets that fit the event (candidates to check, nothing is fetched). */
  dataCandidates: string[];
  disclaimer: string;
};

/** Event types with a well-understood mechanism worth explaining. */
const EXPLANATORY: Record<string, number> = {
  tropical_cyclone: 80,
  earthquake: 75,
  volcano: 80,
  tsunami: 75,
  ice: 85,
  coral_bleaching: 80,
  algal_bloom: 70,
  heatwave: 70,
  drought: 65,
  wildfire: 65,
  flood: 60,
  dust_storm: 70,
  tornado: 60,
  winter_storm: 55,
  landslide: 50,
};

/** Open datasets by event type (names only; 090/093 attach them as evidence). */
const DATASETS: Record<string, string[]> = {
  tropical_cyclone: ['NHC best track (HURDAT2)', 'GOES imagery', 'GPM IMERG rainfall'],
  earthquake: ['USGS ComCat event data', 'USGS ShakeMap'],
  tsunami: ['NOAA NCEI tsunami database', 'DART buoy records'],
  volcano: ['Smithsonian GVP eruption records', 'Sentinel-5P SO₂'],
  wildfire: ['NASA FIRMS active fires', 'Landsat/Sentinel-2 burn scars'],
  flood: ['GPM IMERG rainfall', 'Copernicus EMS flood maps'],
  drought: ['U.S. Drought Monitor / GRACE soil moisture', 'MODIS vegetation index'],
  heatwave: ['ERA5 temperature reanalysis', 'MODIS land surface temperature'],
  ice: ['NSIDC sea ice index', 'ICESat-2 elevation'],
  algal_bloom: ['MODIS/VIIRS ocean colour (chlorophyll)'],
  coral_bleaching: ['NOAA Coral Reef Watch heat stress'],
  dust_storm: ['MODIS aerosol optical depth', 'CALIPSO aerosol profiles'],
  tornado: ['NOAA SPC storm reports'],
  winter_storm: ['GOES imagery', 'NOHRSC snow analysis'],
  landslide: ['NASA Global Landslide Catalog'],
};

/** Event types that produce strong imagery from orbit. */
const VISUAL: Record<string, number> = {
  tropical_cyclone: 40,
  wildfire: 35,
  volcano: 40,
  algal_bloom: 40,
  ice: 35,
  dust_storm: 35,
  flood: 30,
  earthquake: 15,
  drought: 25,
  heatwave: 20,
  coral_bleaching: 25,
  tsunami: 20,
  tornado: 15,
  winter_storm: 25,
  landslide: 20,
};

const OPEN_DATA_INSTITUTIONS = new Set([
  'nasa',
  'noaa',
  'nhc',
  'usgs',
  'esa',
  'copernicus',
  'eumetsat',
  'jma',
]);

const HARM =
  /\b(death toll|deaths?|dead|died|killed|fatalit(y|ies)|casualt(y|ies)|victims?|injured|missing|bodies|refugees|displaced|homeless|starvation|famine)\b/i;
const SCIENCE =
  /\b(scientists?|researchers?|measured|measurements?|data|study|model(s|led)?|mechanism|because|caused by|why|record|instrument|satellite|observ\w+|temperature|pressure|magnitude|rate)\b/gi;

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function scoreTopic(input: ScorecardInput): Scorecard {
  const now = input.now ?? new Date();
  const text = input.texts.join(' \n ');
  const warnings: Warning[] = [];
  const criteria: CriterionScore[] = [];
  const add = (id: ScoreCriterion, value: number, reasons: string[]) =>
    criteria.push({
      id,
      label: SCORE_CRITERIA[id].label,
      value: clamp(value),
      weight: SCORE_CRITERIA[id].weight,
      reasons,
    });
  const typeLabel = input.eventType
    ? (EVENT_TYPES[input.eventType]?.label ?? input.eventType)
    : null;

  // Novelty: recency of the latest report and whether it is still developing.
  const last = input.lastPublishedAt ? Date.parse(input.lastPublishedAt) : NaN;
  const first = input.firstPublishedAt ? Date.parse(input.firstPublishedAt) : NaN;
  if (Number.isFinite(last)) {
    const days = Math.max(0, (now.getTime() - last) / 86_400_000);
    const recency = days <= 2 ? 100 : Math.max(0, 100 - ((days - 2) / 28) * 100);
    const span = Number.isFinite(first) ? (last - first) / 86_400_000 : 0;
    const developing = input.itemCount >= 3 && span >= 1 && days <= 7 ? 10 : 0;
    add('novelty', recency + developing, [
      `latest report ${days < 1 ? 'less than a day' : Math.round(days) + ' days'} ago`,
      ...(developing
        ? [`developing story: ${input.itemCount} reports over ${Math.round(span)} days`]
        : []),
    ]);
    if (days > 21) {
      warnings.push({
        code: 'stale',
        severity: 'info',
        message: 'The latest report is more than three weeks old; check for newer developments.',
      });
    }
  } else {
    add('novelty', 30, ['no publication dates']);
    warnings.push({
      code: 'undated',
      severity: 'caution',
      message: 'Reports carry no publication date; novelty is unknown.',
    });
  }

  // Explanatory value: mechanism worth explaining, breadth, scientific language.
  const base = input.eventType ? (EXPLANATORY[input.eventType] ?? 50) : 35;
  const breadth = Math.min(input.categories.length, 4) * 4;
  const scienceTerms = [...new Set((text.match(SCIENCE) ?? []).map((t) => t.toLowerCase()))];
  const science = Math.min(scienceTerms.length, 5) * 3;
  add('explanatory', base + breadth + science - 10, [
    typeLabel ? `${typeLabel}: mechanism value ${base}` : 'no recognised natural event type',
    `${input.categories.length} topic categories (${input.categories.map((c) => TOPIC_CATEGORIES[c].label).join(', ') || 'none'})`,
    scienceTerms.length
      ? 'scientific terms: ' + scienceTerms.slice(0, 5).join(', ')
      : 'no scientific terms in the reports',
  ]);

  // Available data: open datasets for the event type and open-data institutions involved.
  const dataCandidates = input.eventType ? (DATASETS[input.eventType] ?? []) : [];
  const openInstitutions = input.institutions.filter((i) => OPEN_DATA_INSTITUTIONS.has(i));
  add('data', 20 + dataCandidates.length * 20 + openInstitutions.length * 10, [
    dataCandidates.length
      ? 'candidate datasets: ' + dataCandidates.join('; ')
      : 'no known open dataset for this topic',
    openInstitutions.length
      ? 'open-data institutions involved: ' +
        openInstitutions.map((i) => INSTITUTIONS[i]?.label ?? i).join(', ')
      : 'no open-data institution named',
  ]);
  if (!dataCandidates.length) {
    warnings.push({
      code: 'no_dataset',
      severity: 'caution',
      message: 'No open dataset is known for this topic; charts and maps may lack primary data.',
    });
  }

  // Visualisability: imagery from orbit, map reference, satellite coverage.
  const visual = input.eventType ? (VISUAL[input.eventType] ?? 15) : 10;
  add(
    'visual',
    20 + visual + (input.hasMapPoint ? 20 : 0) + (input.categories.includes('satellites') ? 20 : 0),
    [
      typeLabel ? `${typeLabel}: imagery value ${visual}` : 'no event imagery type',
      input.hasMapPoint
        ? `map reference available (${input.placeCount} place${input.placeCount === 1 ? '' : 's'})`
        : 'no map reference',
      input.categories.includes('satellites')
        ? 'satellite observations reported'
        : 'no satellite observations reported',
    ],
  );
  if (!input.hasMapPoint) {
    warnings.push({
      code: 'no_map',
      severity: 'info',
      message: 'No map reference: the place is unknown or not in the gazetteer.',
    });
  }

  // Source situation: independent origins (087), primary sources.
  const originsValue = [0, 25, 55, 75, 90][Math.min(input.independentOrigins, 4)]!;
  add('sources', originsValue + (input.primaryOrigins > 0 ? 10 : 0), [
    `${input.independentOrigins} independent origin${input.independentOrigins === 1 ? '' : 's'} from ${input.itemCount} report${input.itemCount === 1 ? '' : 's'}`,
    input.primaryOrigins > 0
      ? `${input.primaryOrigins} from a scientific institution`
      : 'no scientific institution among the originators',
  ]);
  if (input.independentOrigins < 2) {
    warnings.push({
      code: 'single_origin',
      severity: 'serious',
      message: 'Only one independent origin: core statements cannot be cross-checked yet.',
    });
  }
  if (input.itemCount > input.independentOrigins) {
    warnings.push({
      code: 'reposts',
      severity: 'info',
      message: `${input.itemCount - input.independentOrigins} report(s) repeat another origin and were not counted as confirmation.`,
    });
  }
  if (input.primaryOrigins === 0) {
    warnings.push({
      code: 'no_primary',
      severity: 'caution',
      message: 'No scientific institution among the originators; look for primary sources.',
    });
  }

  // Ethical sensitivity: human harm, ongoing emergencies.
  const harm = [
    ...new Set((text.match(new RegExp(HARM.source, 'gi')) ?? []).map((t) => t.toLowerCase())),
  ];
  const ongoing =
    input.categories.includes('natural_disasters') &&
    Number.isFinite(last) &&
    now.getTime() - last < 3 * 86_400_000;
  const sensitivity = (harm.length ? 60 + Math.min(harm.length, 4) * 10 : 0) + (ongoing ? 20 : 0);
  add('sensitivity', sensitivity, [
    harm.length ? 'human harm reported: ' + harm.slice(0, 4).join(', ') : 'no human harm reported',
    ongoing ? 'ongoing natural disaster (latest report within 3 days)' : 'not an ongoing emergency',
  ]);
  if (harm.length) {
    warnings.push({
      code: 'human_harm',
      severity: 'serious',
      message:
        'People were harmed: no sensational framing, no images of victims, numbers only from official sources.',
    });
  }
  if (ongoing) {
    warnings.push({
      code: 'ongoing',
      severity: 'caution',
      message:
        'Ongoing emergency: figures change quickly; refer viewers to official warnings and date every number.',
    });
  }

  const weighted = criteria.reduce((sum, c) => sum + c.value * c.weight, 0);
  const overall = clamp(weighted - sensitivity * 0.15);
  return {
    version: SCORECARD_VERSION,
    overall,
    recommendation: overall >= 70 ? 'strong' : overall >= 50 ? 'possible' : 'weak',
    criteria,
    warnings,
    dataCandidates,
    disclaimer: SCORECARD_DISCLAIMER,
  };
}
