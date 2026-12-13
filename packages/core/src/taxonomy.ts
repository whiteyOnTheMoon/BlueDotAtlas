/**
 * Roadmap 088: topic taxonomy and place reference.
 *
 * Seven topic categories (several per topic are allowed, one is primary), and a location
 * with the place chain (specific → region → ocean/continent), an approximate point for maps
 * and the time range. Category and place filters work on these normalised ids.
 */

import { EVENT_TYPES, PLACES } from './clustering.js';

export const TAXONOMY_VERSION = 'taxonomy-088-v1';

export const TOPIC_CATEGORIES = {
  climate_change: { label: 'Climate change', de: 'Klimawandel' },
  extreme_weather: { label: 'Extreme weather', de: 'Extremwetter' },
  oceans: { label: 'Oceans', de: 'Ozeane' },
  satellites: { label: 'Satellites', de: 'Satelliten' },
  natural_disasters: { label: 'Natural disasters', de: 'Naturkatastrophen' },
  ecosystems: { label: 'Ecosystems', de: 'Ökosysteme' },
  geology: { label: 'Geology', de: 'Geologie' },
} as const;

export type TopicCategory = keyof typeof TOPIC_CATEGORIES;
export const topicCategories = Object.keys(TOPIC_CATEGORIES) as TopicCategory[];

export function isTopicCategory(value: unknown): value is TopicCategory {
  return typeof value === 'string' && value in TOPIC_CATEGORIES;
}

/** Event types (086) → categories. */
const EVENT_CATEGORIES: Record<string, TopicCategory[]> = {
  tropical_cyclone: ['extreme_weather', 'natural_disasters'],
  earthquake: ['geology', 'natural_disasters'],
  tsunami: ['natural_disasters', 'oceans', 'geology'],
  volcano: ['geology', 'natural_disasters'],
  wildfire: ['natural_disasters', 'ecosystems'],
  flood: ['extreme_weather', 'natural_disasters'],
  drought: ['extreme_weather', 'ecosystems'],
  heatwave: ['extreme_weather', 'climate_change'],
  tornado: ['extreme_weather', 'natural_disasters'],
  winter_storm: ['extreme_weather'],
  landslide: ['natural_disasters', 'geology'],
  dust_storm: ['extreme_weather'],
  ice: ['climate_change'],
  algal_bloom: ['oceans', 'ecosystems'],
  coral_bleaching: ['oceans', 'ecosystems', 'climate_change'],
};

/** Keywords per category (lower case, accents folded). */
const CATEGORY_PATTERNS: Record<TopicCategory, RegExp> = {
  climate_change:
    /\b(climate change|global warming|greenhouse gas(es)?|carbon dioxide|co2|methane|emissions|sea[- ]level rise|warming|ipcc|paris agreement|glacier(s)? (melt|retreat)|permafrost|record (warm|hot)(est)? (year|month))\b/,
  extreme_weather:
    /\b(extreme weather|heavy rain(fall)?|record rain(fall)?|storm surge|hail|blizzard|heat ?wave|monsoon|atmospheric river|derecho|severe (storm|weather)|wind gusts?)\b/,
  oceans:
    /\b(oceans?|seas?|sea surface|marine|coral|reefs?|currents?|gulf stream|el nino|la nina|enso|upwelling|plankton|coast(al)?|tides?)\b/,
  satellites:
    /\b(satellites?|landsat|sentinel-?\d?\w?|modis|viirs|goes-?\d+|terra|aqua|suomi|noaa-\d+|from orbit|from space|space station|iss|astronauts?|earth observatory|instrument(s)?|radar imagery|spacecraft)\b/,
  natural_disasters:
    /\b(disasters?|evacuat\w*|death toll|casualt(y|ies)|destroyed|devastat\w*|emergency|damage[sd]?|displaced|rescue)\b/,
  ecosystems:
    /\b(ecosystems?|biodiversity|species|habitats?|forests?|deforestation|wildlife|vegetation|wetlands?|mangroves?|bloom(s)?|phytoplankton|coral|migration|crops?|agricultur\w*)\b/,
  geology:
    /\b(geolog\w*|earthquakes?|faults?|tectonic|plates?|volcan\w*|magma|lava|seismic|landslides?|erosion|rock(s)?|minerals?|crust|sediment\w*)\b/,
};

export type PlaceKind = 'ocean' | 'sea' | 'continent' | 'region' | 'country' | 'state';

/** Approximate centroids for map references (degrees, WGS 84) and ISO 3166 codes. */
export const PLACE_GEO: Record<
  string,
  { lat: number; lon: number; kind: PlaceKind; iso?: string }
> = {
  atlantic: { lat: 0, lon: -30, kind: 'ocean' },
  pacific: { lat: 0, lon: -160, kind: 'ocean' },
  indian_ocean: { lat: -20, lon: 80, kind: 'ocean' },
  arctic: { lat: 80, lon: 0, kind: 'region' },
  antarctica: { lat: -80, lon: 0, kind: 'continent', iso: 'AQ' },
  caribbean: { lat: 15, lon: -75, kind: 'sea' },
  gulf_of_mexico: { lat: 25, lon: -90, kind: 'sea' },
  mediterranean: { lat: 35, lon: 18, kind: 'sea' },
  europe: { lat: 50, lon: 10, kind: 'continent' },
  africa: { lat: 5, lon: 20, kind: 'continent' },
  asia: { lat: 35, lon: 100, kind: 'continent' },
  south_america: { lat: -15, lon: -60, kind: 'continent' },
  north_america: { lat: 45, lon: -100, kind: 'continent' },
  oceania: { lat: -25, lon: 140, kind: 'region' },
  united_states: { lat: 39, lon: -98, kind: 'country', iso: 'US' },
  florida: { lat: 28, lon: -82, kind: 'state', iso: 'US-FL' },
  texas: { lat: 31, lon: -99, kind: 'state', iso: 'US-TX' },
  louisiana: { lat: 31, lon: -92, kind: 'state', iso: 'US-LA' },
  california: { lat: 37, lon: -120, kind: 'state', iso: 'US-CA' },
  alaska: { lat: 64, lon: -152, kind: 'state', iso: 'US-AK' },
  hawaii: { lat: 20.5, lon: -157, kind: 'state', iso: 'US-HI' },
  carolinas: { lat: 35, lon: -80, kind: 'region' },
  canada: { lat: 56, lon: -106, kind: 'country', iso: 'CA' },
  mexico: { lat: 23, lon: -102, kind: 'country', iso: 'MX' },
  jamaica: { lat: 18.1, lon: -77.3, kind: 'country', iso: 'JM' },
  cuba: { lat: 21.5, lon: -79.5, kind: 'country', iso: 'CU' },
  haiti: { lat: 19, lon: -72.5, kind: 'country', iso: 'HT' },
  puerto_rico: { lat: 18.2, lon: -66.5, kind: 'region', iso: 'PR' },
  bahamas: { lat: 24.5, lon: -77.5, kind: 'country', iso: 'BS' },
  brazil: { lat: -10, lon: -52, kind: 'country', iso: 'BR' },
  chile: { lat: -33, lon: -71, kind: 'country', iso: 'CL' },
  peru: { lat: -9, lon: -75, kind: 'country', iso: 'PE' },
  argentina: { lat: -34, lon: -64, kind: 'country', iso: 'AR' },
  japan: { lat: 36.5, lon: 138, kind: 'country', iso: 'JP' },
  philippines: { lat: 12.5, lon: 122, kind: 'country', iso: 'PH' },
  taiwan: { lat: 23.7, lon: 121, kind: 'region', iso: 'TW' },
  china: { lat: 35, lon: 104, kind: 'country', iso: 'CN' },
  india: { lat: 22, lon: 79, kind: 'country', iso: 'IN' },
  bangladesh: { lat: 23.7, lon: 90.3, kind: 'country', iso: 'BD' },
  pakistan: { lat: 30, lon: 70, kind: 'country', iso: 'PK' },
  indonesia: { lat: -2.5, lon: 118, kind: 'country', iso: 'ID' },
  turkey: { lat: 39, lon: 35, kind: 'country', iso: 'TR' },
  iceland: { lat: 64.9, lon: -18.6, kind: 'country', iso: 'IS' },
  italy: { lat: 42.8, lon: 12.5, kind: 'country', iso: 'IT' },
  greece: { lat: 39, lon: 22, kind: 'country', iso: 'GR' },
  spain: { lat: 40, lon: -3.7, kind: 'country', iso: 'ES' },
  germany: { lat: 51, lon: 10.4, kind: 'country', iso: 'DE' },
  austria: { lat: 47.5, lon: 14.5, kind: 'country', iso: 'AT' },
  united_kingdom: { lat: 54, lon: -2.5, kind: 'country', iso: 'GB' },
  australia: { lat: -25, lon: 134, kind: 'country', iso: 'AU' },
  new_zealand: { lat: -41.5, lon: 172.5, kind: 'country', iso: 'NZ' },
  morocco: { lat: 31.8, lon: -7.1, kind: 'country', iso: 'MA' },
  libya: { lat: 27, lon: 17, kind: 'country', iso: 'LY' },
  madagascar: { lat: -19, lon: 46.7, kind: 'country', iso: 'MG' },
  mozambique: { lat: -18.7, lon: 35.5, kind: 'country', iso: 'MZ' },
};

const SPECIFICITY: Record<PlaceKind, number> = {
  state: 5,
  country: 4,
  region: 3,
  sea: 3,
  continent: 1,
  ocean: 1,
};

export type TopicPlace = {
  id: string;
  label: string;
  kind: PlaceKind;
  iso: string | null;
  lat: number;
  lon: number;
};

export type TopicLocation = {
  /** Places named in the topic, most specific first. */
  places: TopicPlace[];
  /** Every place id plus all parent regions, for filtering ("caribbean" finds Jamaica). */
  placeChain: string[];
  /** Point for maps: explicit coordinates from the text, else the most specific place. */
  point: { lat: number; lon: number; source: 'text' | 'place'; placeId: string | null } | null;
  /** Rough extent of all named places (degrees). */
  bbox: [west: number, south: number, east: number, north: number] | null;
};

export type TopicClassification = {
  version: string;
  categories: { id: TopicCategory; score: number; reasons: string[] }[];
  primaryCategory: TopicCategory | null;
  location: TopicLocation;
  time: { start: string | null; end: string | null };
};

export type TaxonomyInput = {
  texts: string[];
  eventType?: string | null;
  places?: string[];
  firstPublishedAt?: string | null;
  lastPublishedAt?: string | null;
};

function fold(text: string) {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** "45.2°N 141.3°E", "45.2 N, 141.3 W", "lat 45.2 lon -141.3" → point, or null. */
export function coordinatesIn(text: string): { lat: number; lon: number } | null {
  const hemi = text.match(
    /(\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])\b[\s,;/]*(\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])\b/,
  );
  if (hemi) {
    const lat = Number(hemi[1]) * (hemi[2] === 'S' ? -1 : 1);
    const lon = Number(hemi[3]) * (hemi[4] === 'W' ? -1 : 1);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
  }
  const named = text.match(
    /\blat(?:itude)?[:\s]+(-?\d{1,2}(?:\.\d+)?)[,;\s]+lon(?:g(?:itude)?)?[:\s]+(-?\d{1,3}(?:\.\d+)?)/i,
  );
  if (named) {
    const lat = Number(named[1]);
    const lon = Number(named[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
  }
  return null;
}

function chain(id: string, out: Set<string>) {
  if (out.has(id) || !PLACES[id]) return;
  out.add(id);
  for (const p of PLACES[id]!.parents) chain(p, out);
}

export function placeLocation(placeIds: string[], texts: string[] = []): TopicLocation {
  const known = [...new Set(placeIds)].filter((id) => PLACES[id] && PLACE_GEO[id]);
  // Drop places that are only parents of other named places ("Caribbean" next to "Jamaica").
  const ancestorsOfOthers = new Set<string>();
  for (const id of known) {
    const up = new Set<string>();
    chain(id, up);
    up.delete(id);
    up.forEach((a) => ancestorsOfOthers.add(a));
  }
  const specific = known.filter((id) => !ancestorsOfOthers.has(id));
  const places = specific
    .map((id) => ({
      id,
      label: PLACES[id]!.label,
      kind: PLACE_GEO[id]!.kind,
      iso: PLACE_GEO[id]!.iso ?? null,
      lat: PLACE_GEO[id]!.lat,
      lon: PLACE_GEO[id]!.lon,
    }))
    .sort(
      (a, b) =>
        SPECIFICITY[b.kind] - SPECIFICITY[a.kind] ||
        placeIds.indexOf(a.id) - placeIds.indexOf(b.id),
    );
  const all = new Set<string>();
  known.forEach((id) => chain(id, all));
  let point: TopicLocation['point'] = null;
  for (const t of texts) {
    const c = coordinatesIn(t);
    if (c) {
      point = { ...c, source: 'text', placeId: null };
      break;
    }
  }
  if (!point && places[0]) {
    point = { lat: places[0].lat, lon: places[0].lon, source: 'place', placeId: places[0].id };
  }
  const bbox: TopicLocation['bbox'] = places.length
    ? [
        Math.min(...places.map((p) => p.lon)),
        Math.min(...places.map((p) => p.lat)),
        Math.max(...places.map((p) => p.lon)),
        Math.max(...places.map((p) => p.lat)),
      ]
    : null;
  return { places, placeChain: [...all].sort(), point, bbox };
}

/** Categories and location for a topic (e.g. an event cluster with its member texts). */
export function classifyTopic(input: TaxonomyInput): TopicClassification {
  const text = fold(input.texts.join(' \n '));
  const scores = new Map<TopicCategory, { score: number; reasons: string[] }>();
  const add = (id: TopicCategory, score: number, reason: string) => {
    const entry = scores.get(id) ?? { score: 0, reasons: [] };
    entry.score += score;
    if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
    scores.set(id, entry);
  };
  if (input.eventType && EVENT_CATEGORIES[input.eventType]) {
    EVENT_CATEGORIES[input.eventType]!.forEach((id, rank) =>
      add(
        id,
        rank === 0 ? 3 : 2,
        'event type: ' + (EVENT_TYPES[input.eventType!]?.label ?? input.eventType),
      ),
    );
  }
  for (const id of topicCategories) {
    const pattern = new RegExp(CATEGORY_PATTERNS[id].source, 'g');
    const hits = [...new Set([...text.matchAll(pattern)].map((m) => m[0]))];
    if (hits.length) add(id, Math.min(hits.length, 3), 'keywords: ' + hits.slice(0, 4).join(', '));
  }
  const ranked = [...scores.entries()]
    .filter(([, v]) => v.score >= 2)
    .sort(
      (a, b) =>
        b[1].score - a[1].score || topicCategories.indexOf(a[0]) - topicCategories.indexOf(b[0]),
    )
    .map(([id, v]) => ({ id, score: v.score, reasons: v.reasons }));
  return {
    version: TAXONOMY_VERSION,
    categories: ranked,
    primaryCategory: ranked[0]?.id ?? null,
    location: placeLocation(input.places ?? [], input.texts),
    time: { start: input.firstPublishedAt ?? null, end: input.lastPublishedAt ?? null },
  };
}
