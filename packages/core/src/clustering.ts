/**
 * Roadmap 086: group news items that report on the same event.
 *
 * Deterministic and explainable: every link carries the signals that produced it, and every
 * refusal names the rule that kept two items apart. Signals:
 * - time window (default 7 days between publications),
 * - natural event type (tropical cyclone, earthquake, wildfire, …),
 * - named event (storm name, earthquake magnitude),
 * - place (small gazetteer with parent regions),
 * - institution (NASA, NOAA, USGS, …),
 * - key terms and TF-IDF cosine similarity of title + summary (the "semantic" part; no paid
 *   embedding service is used).
 *
 * Hard rules (never merged): different event types, different storm names, magnitudes more
 * than 0.3 apart, places that do not overlap (incl. parent regions), or a time gap beyond the
 * window. Clustering is average-linkage over members with every rule checked against every
 * member, so one bridging article cannot chain two events together.
 */

export const CLUSTERING_VERSION = 'cluster-086-v2';

/** Near misses listed per cluster (most relevant first: in processing order). */
const MAX_KEPT_APART = 10;

export type ClusterInput = {
  id: string;
  title: string;
  summary?: string | null;
  publishedAt?: string | null;
  sourceId?: string | null;
  credit?: string | null;
};

export type ClusterOptions = {
  /** Maximum distance between two publications of the same event. */
  windowDays?: number | undefined;
  /** Minimum average link score to join a cluster. */
  threshold?: number | undefined;
};

export type ItemFeatures = {
  id: string;
  time: number | null;
  eventTypes: string[];
  storms: string[];
  magnitudes: number[];
  places: string[];
  institutions: string[];
  terms: Map<string, number>;
};

export type LinkSignals = {
  score: number;
  similarity: number;
  hoursApart: number | null;
  eventType: string | null;
  namedEvent: string | null;
  places: string[];
  institutions: string[];
  sharedTerms: string[];
};

export type Conflict =
  | { rule: 'time_window'; hoursApart: number }
  | { rule: 'event_type'; a: string[]; b: string[] }
  | { rule: 'named_event'; a: string[]; b: string[] }
  | { rule: 'magnitude'; a: number[]; b: number[] }
  | { rule: 'place'; a: string[]; b: string[] };

export type ClusterMember = {
  id: string;
  /** Average link score to the other members (1 for a single item). */
  score: number;
  /** Strongest link to an earlier member; null for the first member. */
  linkedTo: string | null;
  reasons: string[];
};

export type TopicCluster = {
  key: string;
  label: string;
  eventType: string | null;
  namedEvent: string | null;
  places: string[];
  institutions: string[];
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  members: ClusterMember[];
  /** Nearby clusters that were kept apart, with the rule that separated them. */
  keptApartFrom: { key: string; reason: string }[];
  topTerms: string[];
};

export const EVENT_TYPES: Record<string, { label: string; pattern: RegExp }> = {
  tropical_cyclone: {
    label: 'tropical cyclone',
    pattern: /\b(hurricanes?|typhoons?|cyclones?|tropical (storm|depression)s?)\b/,
  },
  earthquake: { label: 'earthquake', pattern: /\b(earthquakes?|quakes?|seismic|aftershocks?)\b/ },
  tsunami: { label: 'tsunami', pattern: /\btsunamis?\b/ },
  volcano: {
    label: 'volcanic eruption',
    pattern: /\b(volcano(es)?|volcanic|eruptions?|erupts?|lava)\b/,
  },
  wildfire: {
    label: 'wildfire',
    pattern: /\b(wildfires?|bushfires?|forest fires?|fire season|burn scars?)\b/,
  },
  flood: { label: 'flood', pattern: /\b(floods?|flooding|flash floods?|inundat\w*)\b/ },
  drought: { label: 'drought', pattern: /\bdroughts?\b/ },
  heatwave: { label: 'heatwave', pattern: /\b(heat ?waves?|extreme heat|record heat)\b/ },
  tornado: { label: 'tornado', pattern: /\btornado(es)?\b/ },
  winter_storm: { label: 'winter storm', pattern: /\b(blizzards?|winter storms?|snowstorms?)\b/ },
  landslide: { label: 'landslide', pattern: /\b(landslides?|mudslides?)\b/ },
  dust_storm: { label: 'dust storm', pattern: /\b(dust storms?|sandstorms?|saharan dust)\b/ },
  ice: { label: 'ice loss', pattern: /\b(icebergs?|ice shelf|ice shelves|calving|sea ice)\b/ },
  algal_bloom: {
    label: 'algal bloom',
    pattern: /\b(algal blooms?|phytoplankton blooms?|red tides?)\b/,
  },
  coral_bleaching: { label: 'coral bleaching', pattern: /\b(coral bleaching|bleaching event)\b/ },
};

/** Canonical place → aliases and parent regions. Small on purpose; 088 extends it. */
export const PLACES: Record<string, { label: string; aliases: string[]; parents: string[] }> = {
  // Regions and oceans
  atlantic: { label: 'Atlantic Ocean', aliases: ['atlantic'], parents: [] },
  pacific: { label: 'Pacific Ocean', aliases: ['pacific'], parents: [] },
  indian_ocean: { label: 'Indian Ocean', aliases: ['indian ocean'], parents: [] },
  arctic: { label: 'Arctic', aliases: ['arctic', 'greenland'], parents: [] },
  antarctica: {
    label: 'Antarctica',
    aliases: ['antarctica', 'antarctic', 'thwaites', 'ross ice shelf'],
    parents: [],
  },
  caribbean: { label: 'Caribbean', aliases: ['caribbean'], parents: ['atlantic'] },
  gulf_of_mexico: {
    label: 'Gulf of Mexico',
    aliases: ['gulf of mexico', 'gulf of america'],
    parents: ['atlantic'],
  },
  mediterranean: { label: 'Mediterranean', aliases: ['mediterranean'], parents: ['europe'] },
  europe: { label: 'Europe', aliases: ['europe', 'european'], parents: [] },
  africa: { label: 'Africa', aliases: ['africa', 'sahara', 'sahel'], parents: [] },
  asia: { label: 'Asia', aliases: ['asia'], parents: [] },
  south_america: { label: 'South America', aliases: ['south america', 'amazon'], parents: [] },
  north_america: { label: 'North America', aliases: ['north america'], parents: [] },
  oceania: { label: 'Oceania', aliases: ['oceania'], parents: ['pacific'] },
  // Countries and states
  united_states: {
    label: 'United States',
    aliases: ['united states', 'u.s.', 'usa'],
    parents: ['north_america'],
  },
  florida: { label: 'Florida', aliases: ['florida', 'miami', 'tampa'], parents: ['united_states'] },
  texas: { label: 'Texas', aliases: ['texas', 'houston'], parents: ['united_states'] },
  louisiana: {
    label: 'Louisiana',
    aliases: ['louisiana', 'new orleans'],
    parents: ['united_states'],
  },
  california: {
    label: 'California',
    aliases: ['california', 'los angeles'],
    parents: ['united_states'],
  },
  alaska: { label: 'Alaska', aliases: ['alaska', 'aleutian'], parents: ['united_states'] },
  hawaii: {
    label: 'Hawaii',
    aliases: ['hawaii', 'hawaiʻi', 'kilauea', 'mauna loa'],
    parents: ['united_states', 'pacific'],
  },
  carolinas: {
    label: 'Carolinas',
    aliases: ['north carolina', 'south carolina'],
    parents: ['united_states'],
  },
  canada: {
    label: 'Canada',
    aliases: ['canada', 'canadian', 'british columbia', 'quebec'],
    parents: ['north_america'],
  },
  mexico: {
    label: 'Mexico',
    aliases: ['mexico', 'mexican', 'baja california', 'yucatan'],
    parents: ['north_america'],
  },
  jamaica: { label: 'Jamaica', aliases: ['jamaica'], parents: ['caribbean'] },
  cuba: { label: 'Cuba', aliases: ['cuba'], parents: ['caribbean'] },
  haiti: { label: 'Haiti', aliases: ['haiti', 'hispaniola'], parents: ['caribbean'] },
  puerto_rico: { label: 'Puerto Rico', aliases: ['puerto rico'], parents: ['caribbean'] },
  bahamas: { label: 'Bahamas', aliases: ['bahamas'], parents: ['caribbean'] },
  brazil: { label: 'Brazil', aliases: ['brazil'], parents: ['south_america'] },
  chile: { label: 'Chile', aliases: ['chile', 'chilean'], parents: ['south_america', 'pacific'] },
  peru: { label: 'Peru', aliases: ['peru'], parents: ['south_america'] },
  argentina: {
    label: 'Argentina',
    aliases: ['argentina', 'patagonia'],
    parents: ['south_america'],
  },
  japan: {
    label: 'Japan',
    aliases: ['japan', 'japanese', 'tokyo', 'hokkaido', 'okinawa'],
    parents: ['asia', 'pacific'],
  },
  philippines: {
    label: 'Philippines',
    aliases: ['philippines', 'luzon', 'manila'],
    parents: ['asia', 'pacific'],
  },
  taiwan: { label: 'Taiwan', aliases: ['taiwan'], parents: ['asia', 'pacific'] },
  china: { label: 'China', aliases: ['china', 'chinese'], parents: ['asia'] },
  india: { label: 'India', aliases: ['india'], parents: ['asia'] },
  bangladesh: { label: 'Bangladesh', aliases: ['bangladesh'], parents: ['asia'] },
  pakistan: { label: 'Pakistan', aliases: ['pakistan'], parents: ['asia'] },
  indonesia: {
    label: 'Indonesia',
    aliases: ['indonesia', 'sumatra', 'java'],
    parents: ['asia', 'pacific'],
  },
  turkey: {
    label: 'Türkiye',
    aliases: ['turkey', 'turkiye', 'türkiye'],
    parents: ['asia', 'europe'],
  },
  iceland: { label: 'Iceland', aliases: ['iceland', 'reykjanes'], parents: ['europe', 'arctic'] },
  italy: {
    label: 'Italy',
    aliases: ['italy', 'italian', 'sicily', 'etna'],
    parents: ['europe', 'mediterranean'],
  },
  greece: { label: 'Greece', aliases: ['greece', 'greek'], parents: ['europe', 'mediterranean'] },
  spain: {
    label: 'Spain',
    aliases: ['spain', 'spanish', 'canary islands', 'la palma'],
    parents: ['europe'],
  },
  germany: { label: 'Germany', aliases: ['germany', 'german'], parents: ['europe'] },
  austria: { label: 'Austria', aliases: ['austria', 'austrian'], parents: ['europe'] },
  united_kingdom: {
    label: 'United Kingdom',
    aliases: ['united kingdom', 'britain', 'england', 'scotland'],
    parents: ['europe'],
  },
  australia: {
    label: 'Australia',
    aliases: ['australia', 'australian', 'queensland', 'new south wales'],
    parents: ['oceania'],
  },
  new_zealand: { label: 'New Zealand', aliases: ['new zealand'], parents: ['oceania'] },
  morocco: { label: 'Morocco', aliases: ['morocco'], parents: ['africa'] },
  libya: { label: 'Libya', aliases: ['libya'], parents: ['africa', 'mediterranean'] },
  madagascar: { label: 'Madagascar', aliases: ['madagascar'], parents: ['africa', 'indian_ocean'] },
  mozambique: { label: 'Mozambique', aliases: ['mozambique'], parents: ['africa', 'indian_ocean'] },
};

export const INSTITUTIONS: Record<string, { label: string; pattern: RegExp }> = {
  nasa: { label: 'NASA', pattern: /\b(nasa|jpl|goddard)\b/ },
  noaa: { label: 'NOAA', pattern: /\b(noaa|national weather service|nws)\b/ },
  nhc: { label: 'National Hurricane Center', pattern: /\b(national hurricane center|nhc)\b/ },
  usgs: { label: 'USGS', pattern: /\b(usgs|u\.s\. geological survey)\b/ },
  esa: { label: 'ESA', pattern: /\b(esa|european space agency)\b/ },
  copernicus: { label: 'Copernicus', pattern: /\bcopernicus\b/ },
  eumetsat: { label: 'EUMETSAT', pattern: /\beumetsat\b/ },
  jma: { label: 'Japan Meteorological Agency', pattern: /\b(jma|japan meteorological agency)\b/ },
  wmo: { label: 'WMO', pattern: /\b(wmo|world meteorological organization)\b/ },
  ipcc: { label: 'IPCC', pattern: /\bipcc\b/ },
};

const STOPWORDS = new Set(
  `about above after again against all also among and any are around because been before being
  below between both but can could did does doing down during each even few for from further had
  has have having her here hers him his how into its just like made make many may more most much
  must near new news not now off once only other our out over own same she should since some such
  than that the their them then there these they this those through too under until upon very
  via was way were what when where which while who whom why will with within without would year
  years you your said says say one two three first last week weeks day days today image images
  photo photos shows show seen see according report reports reported data`.split(/\s+/),
);

/** Capitalised words that follow "Hurricane"/"Storm" but are not storm names. */
const NOT_STORM_NAMES = new Set(
  `center centre season seasons warning warnings watch watches hunter hunters forecast forecasts
  tracker tracking risk damage surge surges clouds cloud activity prediction predictions names
  category force strength landfall preparedness alley awareness scientists researchers model
  models satellite satellites imagery data glossary week path paths eye eyewall`.split(/\s+/),
);

function fold(text: string) {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

function stem(word: string) {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && word.endsWith('es') && /(ch|sh|x|ss)es$/.test(word))
    return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function terms(text: string) {
  const counts = new Map<string, number>();
  for (const raw of text.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []) {
    const word = raw.replace(/'s$|'/g, '');
    if (word.length < 3 || STOPWORDS.has(word)) continue;
    const s = stem(word);
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  return counts;
}

function hasAlias(lower: string, alias: string) {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z])' + escaped + '($|[^a-z])').test(lower);
}

/** Feature extraction for one item. Exported for tests and the research brief (093). */
export function itemFeatures(item: ClusterInput): ItemFeatures {
  const original = fold(item.title + '. ' + (item.summary ?? ''));
  const lower = original.toLowerCase();
  const eventTypes = Object.entries(EVENT_TYPES)
    .filter(([, t]) => t.pattern.test(lower))
    .map(([id]) => id);
  const storms = new Set<string>();
  for (const m of original.matchAll(
    /\b(?:Hurricane|Typhoon|Cyclone|Tropical Storm|Tropical Depression|Storm)\s+([A-Z][a-z]{2,})\b/g,
  )) {
    const name = m[1]!.toLowerCase();
    if (!NOT_STORM_NAMES.has(name) && !STOPWORDS.has(name)) storms.add(name);
  }
  const magnitudes = new Set<number>();
  for (const m of original.matchAll(
    /\b(?:M|Mw|magnitude[ -])\s?(\d(?:\.\d)?)\b|\b(\d\.\d)[ -]magnitude\b/gi,
  )) {
    const value = Number(m[1] ?? m[2]);
    if (value >= 2 && value <= 9.9) magnitudes.add(value);
  }
  const places = Object.entries(PLACES)
    .filter(([, p]) => p.aliases.some((a) => hasAlias(lower, a)))
    .map(([id]) => id);
  const institutions = Object.entries(INSTITUTIONS)
    .filter(([, i]) => i.pattern.test(lower))
    .map(([id]) => id);
  const time = item.publishedAt ? Date.parse(item.publishedAt) : NaN;
  // Titles weigh double: they name the event.
  const counts = terms(original);
  for (const [t, n] of terms(fold(item.title))) counts.set(t, (counts.get(t) ?? 0) + n);
  return {
    id: item.id,
    time: Number.isFinite(time) ? time : null,
    eventTypes,
    storms: [...storms].sort(),
    magnitudes: [...magnitudes].sort((x, y) => x - y),
    places,
    institutions,
    terms: counts,
  };
}

function withAncestors(places: string[]) {
  const out = new Set<string>();
  const visit = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const p of PLACES[id]?.parents ?? []) visit(p);
  };
  places.forEach(visit);
  return out;
}

/** Places of a and b that are the same or where one contains the other. */
function placeOverlap(a: string[], b: string[]) {
  const aUp = withAncestors(a);
  const bUp = withAncestors(b);
  return [...new Set([...a.filter((p) => bUp.has(p)), ...b.filter((p) => aUp.has(p))])].sort();
}

const intersect = <T>(a: T[], b: T[]) => a.filter((x) => b.includes(x));

/** The first rule that keeps two items apart, or null. */
export function conflictBetween(a: ItemFeatures, b: ItemFeatures, windowDays = 7): Conflict | null {
  if (a.time !== null && b.time !== null) {
    const hoursApart = Math.abs(a.time - b.time) / 3_600_000;
    if (hoursApart > windowDays * 24)
      return { rule: 'time_window', hoursApart: Math.round(hoursApart) };
  }
  if (a.eventTypes.length && b.eventTypes.length && !intersect(a.eventTypes, b.eventTypes).length) {
    return { rule: 'event_type', a: a.eventTypes, b: b.eventTypes };
  }
  if (a.storms.length && b.storms.length && !intersect(a.storms, b.storms).length) {
    return { rule: 'named_event', a: a.storms, b: b.storms };
  }
  if (
    a.magnitudes.length &&
    b.magnitudes.length &&
    !a.magnitudes.some((x) => b.magnitudes.some((y) => Math.abs(x - y) <= 0.3))
  ) {
    return { rule: 'magnitude', a: a.magnitudes, b: b.magnitudes };
  }
  // Roadmap 096: a named storm moves (Cuba → Florida → Bahamas); the same name overrides places.
  const sameStorm = intersect(a.storms, b.storms).length > 0;
  if (
    !sameStorm &&
    a.places.length &&
    b.places.length &&
    !placeOverlap(a.places, b.places).length
  ) {
    return { rule: 'place', a: a.places, b: b.places };
  }
  return null;
}

export function describeConflict(c: Conflict) {
  const places = (ids: string[]) => ids.map((id) => PLACES[id]?.label ?? id).join(', ');
  const title = (name: string) => name[0]!.toUpperCase() + name.slice(1);
  const types = (ids: string[]) => ids.map((id) => EVENT_TYPES[id]?.label ?? id).join(', ');
  switch (c.rule) {
    case 'time_window':
      return `published ${c.hoursApart} h apart (beyond the time window)`;
    case 'event_type':
      return `different event types: ${types(c.a)} vs ${types(c.b)}`;
    case 'named_event':
      return `different named storms: ${c.a.map(title).join(', ')} vs ${c.b.map(title).join(', ')}`;
    case 'magnitude':
      return `different magnitudes: M${c.a.join('/M')} vs M${c.b.join('/M')}`;
    case 'place':
      return `different places: ${places(c.a)} vs ${places(c.b)}`;
  }
}

type Weights = Map<string, number>;

function tfidf(features: ItemFeatures[]) {
  const df = new Map<string, number>();
  for (const f of features) for (const t of f.terms.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const n = features.length;
  return features.map((f) => {
    const w: Weights = new Map();
    let norm = 0;
    for (const [t, count] of f.terms) {
      const value = (1 + Math.log(count)) * Math.log(1 + n / (df.get(t) ?? 1));
      w.set(t, value);
      norm += value * value;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [t, v] of w) w.set(t, v / norm);
    return w;
  });
}

function cosine(a: Weights, b: Weights) {
  let sum = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const [t, v] of small) sum += v * (large.get(t) ?? 0);
  return sum;
}

/** Link score of two compatible items in [0, 1]. */
export function linkSignals(
  a: ItemFeatures,
  b: ItemFeatures,
  wa: Weights,
  wb: Weights,
  windowDays = 7,
): LinkSignals {
  const similarity = cosine(wa, wb);
  const eventType = intersect(a.eventTypes, b.eventTypes)[0] ?? null;
  const storm = intersect(a.storms, b.storms)[0];
  const magnitude = a.magnitudes.find((x) => b.magnitudes.some((y) => Math.abs(x - y) <= 0.3));
  const namedEvent = storm ? 'storm:' + storm : magnitude !== undefined ? 'M' + magnitude : null;
  const places = placeOverlap(a.places, b.places);
  const institutions = intersect(a.institutions, b.institutions);
  const hoursApart =
    a.time !== null && b.time !== null ? Math.abs(a.time - b.time) / 3_600_000 : null;
  const shared = [...wa.keys()]
    .filter((t) => wb.has(t))
    .sort((x, y) => wb.get(y)! + wa.get(y)! - (wb.get(x)! + wa.get(x)!) || x.localeCompare(y))
    .slice(0, 5);
  const score = Math.min(
    1,
    0.45 * similarity +
      (eventType ? 0.2 : 0) +
      (namedEvent ? 0.25 : 0) +
      (places.length ? 0.15 : 0) +
      (institutions.length ? 0.05 : 0) +
      (hoursApart !== null ? 0.1 * Math.max(0, 1 - hoursApart / (windowDays * 24)) : 0),
  );
  return {
    score: Math.round(score * 1000) / 1000,
    similarity: Math.round(similarity * 1000) / 1000,
    hoursApart: hoursApart === null ? null : Math.round(hoursApart * 10) / 10,
    eventType,
    namedEvent,
    places,
    institutions,
    sharedTerms: shared,
  };
}

function describeLink(s: LinkSignals) {
  const reasons: string[] = [];
  if (s.namedEvent) {
    reasons.push(
      s.namedEvent.startsWith('storm:')
        ? 'same named storm: ' + s.namedEvent.slice(6).replace(/^\w/, (c) => c.toUpperCase())
        : 'same magnitude: ' + s.namedEvent,
    );
  }
  if (s.eventType) reasons.push('same event type: ' + EVENT_TYPES[s.eventType]!.label);
  if (s.places.length) {
    reasons.push('shared place: ' + s.places.map((p) => PLACES[p]?.label ?? p).join(', '));
  }
  if (s.institutions.length) {
    reasons.push(
      'same institution: ' + s.institutions.map((i) => INSTITUTIONS[i]?.label ?? i).join(', '),
    );
  }
  if (s.hoursApart !== null) reasons.push(`published ${s.hoursApart} h apart`);
  reasons.push(`text similarity ${s.similarity.toFixed(2)}`);
  if (s.sharedTerms.length) reasons.push('shared terms: ' + s.sharedTerms.join(', '));
  return reasons;
}

/**
 * Group items into topic clusters. Deterministic: same input → same clusters and keys.
 * Items are processed oldest first; an item joins the best cluster it is compatible with
 * (no hard-rule conflict with any member, average score ≥ threshold), else starts a new one.
 */
export function clusterNewsItems(
  items: ClusterInput[],
  options: ClusterOptions = {},
): TopicCluster[] {
  const windowDays = options.windowDays ?? 7;
  const threshold = options.threshold ?? 0.5;
  const sorted = [...items].sort((x, y) => {
    const tx = x.publishedAt ? Date.parse(x.publishedAt) : Infinity;
    const ty = y.publishedAt ? Date.parse(y.publishedAt) : Infinity;
    return tx - ty || x.id.localeCompare(y.id);
  });
  const features = sorted.map(itemFeatures);
  const weights = tfidf(features);

  type Working = {
    members: number[];
    links: Map<number, { to: number | null; signals: LinkSignals | null }>;
  };
  const clusters: Working[] = [];
  const nearMisses = new Map<number, Map<number, string>>(); // cluster → cluster → reason

  sorted.forEach((_, i) => {
    let best: { cluster: number; avg: number; to: number; signals: LinkSignals } | null = null;
    const refused: { cluster: number; reason: string }[] = [];
    clusters.forEach((cluster, ci) => {
      let total = 0;
      let strongest: { to: number; signals: LinkSignals } | null = null;
      for (const m of cluster.members) {
        const conflict = conflictBetween(features[i]!, features[m]!, windowDays);
        if (conflict) {
          // Only report refusals for items that look alike: same event type or similar text.
          const s = linkSignals(features[i]!, features[m]!, weights[i]!, weights[m]!, windowDays);
          if (s.eventType || s.score >= threshold * 0.8 || s.similarity >= 0.3) {
            refused.push({ cluster: ci, reason: describeConflict(conflict) });
          }
          return;
        }
        const s = linkSignals(features[i]!, features[m]!, weights[i]!, weights[m]!, windowDays);
        total += s.score;
        if (!strongest || s.score > strongest.signals.score) strongest = { to: m, signals: s };
      }
      const avg = total / cluster.members.length;
      if (strongest && avg >= threshold && (!best || avg > best.avg)) {
        best = { cluster: ci, avg, ...strongest };
      }
    });
    let home: number;
    if (best) {
      const b = best as { cluster: number; avg: number; to: number; signals: LinkSignals };
      clusters[b.cluster]!.members.push(i);
      clusters[b.cluster]!.links.set(i, { to: b.to, signals: b.signals });
      home = b.cluster;
    } else {
      clusters.push({ members: [i], links: new Map([[i, { to: null, signals: null }]]) });
      home = clusters.length - 1;
    }
    for (const r of refused) {
      if (r.cluster === home) continue;
      const [x, y] = [Math.min(r.cluster, home), Math.max(r.cluster, home)];
      if (!nearMisses.has(x)) nearMisses.set(x, new Map());
      if (!nearMisses.get(x)!.has(y)) nearMisses.get(x)!.set(y, r.reason);
    }
  });

  const keyOf = (c: Working) => 'c-' + sorted[c.members[0]!]!.id;
  return clusters.map((c, ci) => {
    const memberFeatures = c.members.map((m) => features[m]!);
    const tally = (pick: (f: ItemFeatures) => string[]) => {
      const counts = new Map<string, number>();
      for (const f of memberFeatures)
        for (const v of new Set(pick(f))) counts.set(v, (counts.get(v) ?? 0) + 1);
      return [...counts.entries()]
        .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
        .map(([v]) => v);
    };
    const eventTypes = tally((f) => f.eventTypes);
    const storms = tally((f) => f.storms);
    const magnitudes = tally((f) => f.magnitudes.map((m) => 'M' + m));
    const places = tally((f) => f.places);
    const termTotals = new Map<string, number>();
    for (const m of c.members)
      for (const [t, w] of weights[m]!) termTotals.set(t, (termTotals.get(t) ?? 0) + w);
    const topTerms = [...termTotals.entries()]
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, 6)
      .map(([t]) => t);
    const namedEvent = storms[0] ? 'storm:' + storms[0] : (magnitudes[0] ?? null);
    const eventType = eventTypes[0] ?? null;
    const typeLabel = eventType ? EVENT_TYPES[eventType]!.label : null;
    const placeLabel = places[0] ? PLACES[places[0]]!.label : null;
    const label = storms[0]
      ? `${typeLabel ? typeLabel[0]!.toUpperCase() + typeLabel.slice(1) : 'Storm'} ${storms[0][0]!.toUpperCase()}${storms[0].slice(1)}`
      : [
          magnitudes[0],
          typeLabel ? typeLabel[0]!.toUpperCase() + typeLabel.slice(1) : null,
          placeLabel ? (typeLabel || magnitudes[0] ? 'near ' : '') + placeLabel : null,
        ]
          .filter(Boolean)
          .join(' ') || sorted[c.members[0]!]!.title.slice(0, 120);
    const times = memberFeatures.map((f) => f.time).filter((t): t is number => t !== null);
    const members: ClusterMember[] = c.members.map((m) => {
      const link = c.links.get(m)!;
      const others = c.members.filter((o) => o !== m);
      const avg = others.length
        ? others.reduce(
            (sum, o) =>
              sum +
              linkSignals(features[m]!, features[o]!, weights[m]!, weights[o]!, windowDays).score,
            0,
          ) / others.length
        : 1;
      return {
        id: sorted[m]!.id,
        score: Math.round(avg * 1000) / 1000,
        linkedTo: link.to === null ? null : sorted[link.to]!.id,
        reasons: link.signals ? describeLink(link.signals) : ['first report of this event'],
      };
    });
    const keptApartFrom: { key: string; reason: string }[] = [];
    for (const [x, others] of nearMisses) {
      for (const [y, reason] of others) {
        if (x === ci) keptApartFrom.push({ key: keyOf(clusters[y]!), reason });
        if (y === ci) keptApartFrom.push({ key: keyOf(clusters[x]!), reason });
      }
    }
    return {
      key: keyOf(c),
      label,
      eventType,
      namedEvent,
      places,
      institutions: tally((f) => f.institutions),
      firstPublishedAt: times.length ? new Date(Math.min(...times)).toISOString() : null,
      lastPublishedAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
      members,
      keptApartFrom: keptApartFrom.slice(0, MAX_KEPT_APART),
      topTerms,
    };
  });
}
