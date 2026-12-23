/**
 * Roadmap 087: which reports of one event are independent? Reposts of a press release,
 * articles citing the originator and several updates by the same publisher share one origin
 * and count once. The report names the canonical item of every origin and the evidence that
 * tied the others to it.
 *
 * Rules (union of items into origins):
 * 1. same canonical link (tracking parameters, `www.`, scheme and trailing slash ignored);
 * 2. same publisher (source, or institution behind the source / link domain);
 * 3. shared text fragments: ≥ 50 % of the shorter text's 4-word shingles also in the other;
 * 4. attribution: an item that attributes its content to an institution ("according to NASA",
 *    "NASA said", "press release", "Credit: NASA") joins the origin of that institution's own
 *    item in the event — or, when that institution has no item here, the other items that
 *    attribute to it and share ≥ 25 % of fragments.
 */

import { INSTITUTIONS } from './clustering.js';

export const INDEPENDENCE_VERSION = 'independence-087-v1';

export type IndependenceInput = {
  id: string;
  title: string;
  summary?: string | null;
  url: string;
  sourceId: string;
  sourceName?: string | null;
  credit?: string | null;
  publishedAt?: string | null;
};

export type OriginRelation = 'original' | 'same_publisher' | 'repost' | 'citation' | 'same_link';

export type OriginMember = {
  id: string;
  relation: OriginRelation;
  /** The item this one was tied to; null for the canonical item. */
  tiedTo: string | null;
  evidence: string[];
};

export type Origin = {
  /** Canonical item: published by the originator, else the earliest. */
  canonicalId: string;
  /** Institution behind the origin, when known. */
  originator: string | null;
  members: OriginMember[];
};

export type IndependenceReport = {
  version: string;
  reports: number;
  /** Independent confirmations = number of origins. */
  independentOrigins: number;
  /** Reports that do not add an independent confirmation. */
  dependentReports: number;
  origins: Origin[];
};

const DOMAIN_INSTITUTIONS: [RegExp, string][] = [
  [/(^|\.)nasa\.gov$/, 'nasa'],
  [/(^|\.)noaa\.gov$/, 'noaa'],
  [/(^|\.)nhc\.noaa\.gov$/, 'nhc'],
  [/(^|\.)weather\.gov$/, 'noaa'],
  // NOAA's drought (NIDIS) and climate portals (139, DEC-180).
  [/(^|\.)drought\.gov$/, 'noaa'],
  [/(^|\.)climate\.gov$/, 'noaa'],
  [/(^|\.)usgs\.gov$/, 'usgs'],
  [/(^|\.)esa\.int$/, 'esa'],
  [/(^|\.)copernicus\.eu$/, 'copernicus'],
  [/(^|\.)eumetsat\.int$/, 'eumetsat'],
  [/(^|\.)jma\.go\.jp$/, 'jma'],
  [/(^|\.)wmo\.int$/, 'wmo'],
  [/(^|\.)ipcc\.ch$/, 'ipcc'],
];

// core has no DOM/Node typings; WHATWG URL exists in Node, browsers and workers.
type ParsedUrl = {
  protocol: string;
  hostname: string;
  pathname: string;
  searchParams: { entries(): Iterable<[string, string]> };
};
const WhatwgUrl = (globalThis as unknown as { URL: new (input: string) => ParsedUrl }).URL;

const TRACKING = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|ref|cmpid|ocid|soc_src|soc_trk)$/i;

/** Canonical form of a link for comparison; null if it is not an http(s) URL. */
export function canonicalLink(url: string): string | null {
  let parsed: ParsedUrl;
  try {
    parsed = new WhatwgUrl(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const params = [...parsed.searchParams.entries()]
    .filter(([k]) => !TRACKING.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = params.length
    ? '?' + params.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&')
    : '';
  const path = parsed.pathname.replace(/\/+$/, '') || '/';
  return parsed.hostname.replace(/^www\./, '').toLowerCase() + path + query;
}

export function hostInstitution(url: string): string | null {
  try {
    const host = new WhatwgUrl(url).hostname.toLowerCase();
    // Most specific first (nhc.noaa.gov before noaa.gov).
    const hits = DOMAIN_INSTITUTIONS.filter(([re]) => re.test(host));
    return hits.length ? hits[hits.length - 1]![1] : null;
  } catch {
    return null;
  }
}

function institutionIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const [id, inst] of Object.entries(INSTITUTIONS)) if (inst.pattern.test(lower)) return id;
  return null;
}

const INST_NAMES = Object.entries(INSTITUTIONS)
  .map(([, i]) => i.pattern.source.replace(/^\\b\(?|\)?\\b$/g, ''))
  .join('|');
const ATTRIBUTION = [
  new RegExp(
    `\\b(?:according to|said|says|reported by|via|source:|credit:|courtesy of|released by|announced by|from)\\s+(?:the\\s+)?(${INST_NAMES})\\b`,
    'gi',
  ),
  new RegExp(
    `\\b(${INST_NAMES})\\s+(?:said|says|reported|announced|released|stated|scientists said|officials said)\\b`,
    'gi',
  ),
  new RegExp(`\\b(${INST_NAMES})\\s+(?:press release|news release|statement)\\b`, 'gi'),
];

/** Institutions an item attributes its content to. */
export function attributions(text: string): string[] {
  const found = new Set<string>();
  for (const re of ATTRIBUTION) {
    for (const m of text.matchAll(re)) {
      const id = institutionIn(m[1]);
      if (id) found.add(id);
    }
  }
  if (/\bpress release\b|\bnews release\b/i.test(text)) {
    const id = institutionIn(text);
    if (id) found.add(id);
  }
  return [...found].sort();
}

function shingles(text: string) {
  const words =
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .match(/[a-z0-9]+/g) ?? [];
  const out = new Set<string>();
  for (let i = 0; i + 4 <= words.length; i++) out.add(words.slice(i, i + 4).join(' '));
  return out;
}

/** Share of the shorter text's 4-word shingles that also appear in the other text. */
export function fragmentOverlap(a: string, b: string) {
  const sa = shingles(a);
  const sb = shingles(b);
  if (!sa.size || !sb.size) return 0;
  const [small, large] = sa.size <= sb.size ? [sa, sb] : [sb, sa];
  let shared = 0;
  for (const s of small) if (large.has(s)) shared++;
  return shared / small.size;
}

const label = (id: string | null) => (id ? (INSTITUTIONS[id]?.label ?? id) : 'unknown');

/** Independence report for the reports of one event (e.g. a topic cluster's members). */
export function sourceIndependence(items: IndependenceInput[]): IndependenceReport {
  const sorted = [...items].sort((x, y) => {
    const tx = x.publishedAt ? Date.parse(x.publishedAt) : Infinity;
    const ty = y.publishedAt ? Date.parse(y.publishedAt) : Infinity;
    return tx - ty || x.id.localeCompare(y.id);
  });
  const n = sorted.length;
  const text = sorted.map((i) => i.title + '. ' + (i.summary ?? ''));
  const links = sorted.map((i) => canonicalLink(i.url));
  // Publisher: the institution behind the source (credit, link domain), else the source.
  const institution = sorted.map((i) => hostInstitution(i.url) ?? institutionIn(i.credit));
  const publisher = sorted.map((i, k) =>
    institution[k] ? 'inst:' + institution[k] : 'src:' + i.sourceId,
  );
  const cites = text.map((t, k) => attributions(t).filter((a) => a !== institution[k]));

  const parent = sorted.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k]!)));
  const tie = new Map<number, { to: number; relation: OriginRelation; evidence: string[] }>();
  const link = (later: number, earlier: number, relation: OriginRelation, evidence: string[]) => {
    const a = find(later);
    const b = find(earlier);
    if (a === b) return;
    parent[a] = b;
    if (!tie.has(later)) tie.set(later, { to: earlier, relation, evidence });
  };

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < j; i++) {
      if (links[i] && links[i] === links[j]) {
        link(j, i, 'same_link', ['same canonical link: ' + links[i]]);
      }
      if (publisher[i] === publisher[j]) {
        link(j, i, 'same_publisher', [
          'same publisher: ' +
            (institution[i] ? label(institution[i]!) : (sorted[i]!.sourceName ?? 'same source')),
        ]);
      }
      const overlap = fragmentOverlap(text[i]!, text[j]!);
      // j cites the institution that published i.
      if (institution[i] && cites[j]!.includes(institution[i]!)) {
        link(j, i, 'citation', [
          `attributes its content to ${label(institution[i]!)}, the publisher of the original`,
          ...(overlap >= 0.1 ? [`shares ${Math.round(overlap * 100)} % of text fragments`] : []),
        ]);
      }
      // Both cite the same absent originator and share text.
      const common = cites[i]!.filter((c) => cites[j]!.includes(c));
      if (common.length && overlap >= 0.25) {
        link(j, i, 'repost', [
          `both attribute to ${common.map(label).join(', ')}`,
          `shares ${Math.round(overlap * 100)} % of text fragments`,
        ]);
      }
      if (overlap >= 0.5) {
        link(j, i, 'repost', [`shares ${Math.round(overlap * 100)} % of text fragments`]);
      }
    }
  }

  const groups = new Map<number, number[]>();
  for (let k = 0; k < n; k++) {
    const root = find(k);
    groups.set(root, [...(groups.get(root) ?? []), k]);
  }
  const origins: Origin[] = [...groups.values()].map((members) => {
    // Originator: an institution that published a member, else the one most members cite.
    const own = members.find((k) => institution[k]);
    const citedCounts = new Map<string, number>();
    for (const k of members)
      for (const c of cites[k]!) citedCounts.set(c, (citedCounts.get(c) ?? 0) + 1);
    const cited = [...citedCounts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0];
    const originator = own !== undefined ? institution[own]! : (cited?.[0] ?? null);
    const canonical =
      members.find((k) => originator && institution[k] === originator) ?? members[0]!;
    return {
      canonicalId: sorted[canonical]!.id,
      originator,
      members: members.map((k) => {
        if (k === canonical) {
          return {
            id: sorted[k]!.id,
            relation: 'original' as const,
            tiedTo: null,
            evidence: [
              originator && institution[k] === originator
                ? `published by the originator (${label(originator)})`
                : 'earliest report of this origin',
            ],
          };
        }
        const t = tie.get(k);
        return {
          id: sorted[k]!.id,
          relation: t?.relation ?? 'repost',
          tiedTo: t ? sorted[t.to]!.id : sorted[canonical]!.id,
          evidence: t?.evidence ?? ['shares an origin with the canonical report'],
        };
      }),
    };
  });
  origins.sort(
    (a, b) => b.members.length - a.members.length || a.canonicalId.localeCompare(b.canonicalId),
  );
  return {
    version: INDEPENDENCE_VERSION,
    reports: n,
    independentOrigins: origins.length,
    dependentReports: n - origins.length,
    origins,
  };
}
