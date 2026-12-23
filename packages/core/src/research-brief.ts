/**
 * Roadmap 093: research brief. Assembles a short situation, a chronology, the 5–10 most
 * important facts, sources, open questions, visual ideas and a possible dramaturgy from a
 * topic cluster (086–089) and its reviewed claims (090–092).
 *
 * Output is `research-brief.v1` JSON — machine-readable for Script Studio — plus a Markdown
 * rendering for people. Only claims reviewed as confirmed or qualified become facts; blocked
 * claims are listed as "not used" with their reasons and never appear as facts.
 * The brief text is English, like the narration it feeds.
 */
import type { ClaimReview, ReviewVerdict } from './research-review.js';
import type { ClaimTiming } from './research-dates.js';
import { TOPIC_CATEGORIES, type TopicCategory } from './taxonomy.js';

export const RESEARCH_BRIEF_SCHEMA = 'research-brief.v1';
export const RESEARCH_BRIEF_VERSION = 'brief-093-v1';
export const BRIEF_MIN_FACTS = 5;
/** 139 (DEC-180): room for background facts next to the news facts (was 10). */
export const BRIEF_MAX_FACTS = 30;
const CHRONOLOGY_MAX = 12;

export type BriefTopicInput = {
  key: string;
  label: string;
  eventType: string | null;
  namedEvent: string | null;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  itemCount: number;
  independentOrigins: number;
  taxonomy: {
    primaryCategory: TopicCategory | null;
    /** Named places, most specific first (088). */
    places: { label: string }[];
    point: { lat: number; lon: number } | null;
  };
  scorecard: {
    overall: number;
    recommendation: string;
    warnings: { code: string; message: string }[];
    dataCandidates: string[];
  };
  members: { title: string; originalUrl: string; sourceName: string; publishedAt: string | null }[];
};

export type BriefClaimInput = {
  id: string;
  statement: string;
  kind: string;
  keyFigure: boolean;
  value: number | null;
  unit: string | null;
  review: ClaimReview;
  timing: ClaimTiming;
  evidence: {
    kind: 'primary' | 'secondary';
    stance: 'supports' | 'qualifies' | 'contradicts';
    url: string;
    publisher: string;
    locator: string;
    withdrawnAt: string | null;
  }[];
};

export type BriefSourceRef = { publisher: string; url: string; locator: string; kind: string };

export type BriefFact = {
  claimId: string;
  statement: string;
  figure: string | null;
  keyFigure: boolean;
  verdict: Extract<ReviewVerdict, 'confirmed' | 'qualified'>;
  /** How the script may date it (091). */
  when: string;
  caveats: string[];
  sources: BriefSourceRef[];
  /** Claim kind (090); `context` marks background facts (139, DEC-180). Older briefs lack it. */
  kind?: string;
};

export type ResearchBrief = {
  schema: typeof RESEARCH_BRIEF_SCHEMA;
  version: string;
  generatedAt: string;
  topic: {
    key: string;
    title: string;
    category: TopicCategory | null;
    categoryLabel: string | null;
    places: string[];
    point: { lat: number; lon: number } | null;
    score: number;
    recommendation: string;
  };
  situation: string;
  chronology: {
    at: string;
    kind: 'observation' | 'report';
    text: string;
    source: string | null;
    url: string | null;
  }[];
  facts: BriefFact[];
  uncertainties: { claimId: string | null; text: string }[];
  notUsed: { claimId: string; statement: string; reasons: string[] }[];
  sources: {
    publisher: string;
    url: string;
    kind: 'primary' | 'secondary' | 'report';
    claimIds: string[];
  }[];
  visualIdeas: {
    type: 'map' | 'chart' | 'timeline' | 'dataset' | 'footage';
    idea: string;
    claimId: string | null;
  }[];
  dramaturgy: {
    beat: 'hook' | 'context' | 'evidence' | 'uncertainty' | 'outlook';
    text: string;
    claimIds: string[];
  }[];
  dataStand: string[];
  readiness: { ready: boolean; issues: string[] };
};

const DAY_MONTHS = [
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
const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${DAY_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const figureOf = (c: BriefClaimInput) =>
  c.value === null
    ? null
    : `${Number.isInteger(c.value) ? c.value : Number(c.value.toPrecision(6))}${c.unit ? ' ' + c.unit : ''}`;

/** Footage that typically explains an event type (ideas to check, nothing is fetched). */
const FOOTAGE: Record<string, string> = {
  tropical_cyclone: 'Satellite loop of the storm (GOES/Himawari imagery, rights to check)',
  earthquake: 'Shake map and aftershock sequence on a map',
  volcano: 'Satellite view of the plume or thermal anomaly',
  tsunami: 'Wave propagation map with arrival times',
  wildfire: 'Fire perimeter and smoke from satellite imagery',
  flood: 'Before/after satellite imagery of the flooded area',
  ice: 'Sea-ice or glacier extent compared with the long-term mean',
  heatwave: 'Temperature anomaly map',
  drought: 'Soil-moisture or vegetation anomaly map',
  coral_bleaching: 'Degree-heating-week map of the reef',
  algal_bloom: 'Ocean-colour imagery of the bloom',
  dust_storm: 'True-colour satellite view of the dust plume',
};

const VERDICT_RANK: Record<ReviewVerdict, number> = {
  confirmed: 0,
  qualified: 1,
  unclear: 2,
  blocked: 3,
};

export function buildResearchBrief(input: {
  topic: BriefTopicInput;
  claims: BriefClaimInput[];
  dataStand: { lines: string[] };
  generatedAt?: Date;
}): ResearchBrief {
  const { topic, claims } = input;
  const generatedAt = (input.generatedAt ?? new Date()).toISOString();
  const category = topic.taxonomy.primaryCategory;
  const activeEvidence = (c: BriefClaimInput) => c.evidence.filter((e) => e.withdrawnAt === null);

  // Facts: confirmed before qualified, key figures first, more primary support first.
  const usable = claims
    .filter((c) => c.review.verdict === 'confirmed' || c.review.verdict === 'qualified')
    .map((c, index) => ({ c, index }))
    .sort(
      (a, b) =>
        VERDICT_RANK[a.c.review.verdict] - VERDICT_RANK[b.c.review.verdict] ||
        Number(b.c.keyFigure) - Number(a.c.keyFigure) ||
        activeEvidence(b.c).filter((e) => e.kind === 'primary').length -
          activeEvidence(a.c).filter((e) => e.kind === 'primary').length ||
        a.index - b.index,
    )
    .map(({ c }) => c);
  const facts: BriefFact[] = usable.slice(0, BRIEF_MAX_FACTS).map((c) => ({
    claimId: c.id,
    statement: c.statement,
    figure: figureOf(c),
    keyFigure: c.keyFigure,
    verdict: c.review.verdict as 'confirmed' | 'qualified',
    when: c.timing.scriptPhrase,
    caveats:
      c.review.verdict === 'qualified'
        ? [...c.review.reasons.map((r) => r.detail), ...c.review.differences]
        : [],
    sources: activeEvidence(c)
      .filter((e) => e.stance === 'supports')
      .map((e) => ({ publisher: e.publisher, url: e.url, locator: e.locator, kind: e.kind })),
    kind: c.kind,
  }));
  const factIds = new Set(facts.map((f) => f.claimId));

  const notUsed = claims
    .filter((c) => c.review.verdict === 'blocked')
    .map((c) => ({
      claimId: c.id,
      statement: c.statement,
      reasons: c.review.reasons.map((r) => r.detail),
    }));

  // Open questions: unclear claims, caveats of qualified facts, dating warnings, scorecard warnings.
  const uncertainties: ResearchBrief['uncertainties'] = [];
  for (const c of claims) {
    if (c.review.verdict === 'unclear') {
      uncertainties.push({
        claimId: c.id,
        text: `Unclear: "${c.statement}" (${c.review.reasons.map((r) => r.detail).join('; ')})`,
      });
    } else if (c.review.verdict === 'qualified' && factIds.has(c.id)) {
      for (const d of c.review.differences) uncertainties.push({ claimId: c.id, text: d });
      for (const r of c.review.reasons) {
        if (
          r.code === 'disputed' ||
          r.code === 'contradicting_source' ||
          r.code === 'spectacular_single_source'
        )
          uncertainties.push({ claimId: c.id, text: `"${c.statement}": ${r.detail}` });
      }
    }
    if (c.review.verdict !== 'blocked' && c.timing.warnings.includes('old_data_newly_published')) {
      uncertainties.push({ claimId: c.id, text: `"${c.statement}" is ${c.timing.scriptPhrase}` });
    }
  }
  for (const w of topic.scorecard.warnings) uncertainties.push({ claimId: null, text: w.message });

  // Chronology: observations of usable claims and the reports of the cluster, oldest first.
  const chronology: ResearchBrief['chronology'] = [];
  for (const c of usable) {
    const at = c.timing.observation.start;
    if (at)
      chronology.push({ at, kind: 'observation', text: c.statement, source: null, url: null });
  }
  const seenTitles = new Set<string>();
  for (const m of topic.members) {
    if (!m.publishedAt || seenTitles.has(m.title.toLowerCase())) continue;
    seenTitles.add(m.title.toLowerCase());
    chronology.push({
      at: m.publishedAt,
      kind: 'report',
      text: m.title,
      source: m.sourceName,
      url: m.originalUrl,
    });
  }
  chronology.sort(
    (a, b) =>
      a.at.localeCompare(b.at) || (a.kind === b.kind ? 0 : a.kind === 'observation' ? -1 : 1),
  );
  if (chronology.length > CHRONOLOGY_MAX) {
    // Keep every observation, then the earliest and latest reports.
    const obs = chronology.filter((e) => e.kind === 'observation');
    const reports = chronology.filter((e) => e.kind === 'report');
    const room = Math.max(2, CHRONOLOGY_MAX - obs.length);
    const keep = [
      ...reports.slice(0, Math.ceil(room / 2)),
      ...reports.slice(-Math.floor(room / 2)),
    ];
    chronology.splice(
      0,
      chronology.length,
      ...[...obs, ...new Set(keep)].sort((a, b) => a.at.localeCompare(b.at)),
    );
  }

  // Sources: evidence first (primary before secondary), then the cluster's reports.
  const sourceMap = new Map<string, ResearchBrief['sources'][number]>();
  for (const c of claims) {
    if (c.review.verdict === 'blocked') continue;
    for (const e of activeEvidence(c)) {
      const s = sourceMap.get(e.url) ?? {
        publisher: e.publisher,
        url: e.url,
        kind: e.kind,
        claimIds: [],
      };
      if (e.kind === 'primary') s.kind = 'primary';
      if (!s.claimIds.includes(c.id)) s.claimIds.push(c.id);
      sourceMap.set(e.url, s);
    }
  }
  for (const m of topic.members) {
    if (!sourceMap.has(m.originalUrl))
      sourceMap.set(m.originalUrl, {
        publisher: m.sourceName,
        url: m.originalUrl,
        kind: 'report',
        claimIds: [],
      });
  }
  const order = { primary: 0, secondary: 1, report: 2 } as const;
  const sources = [...sourceMap.values()].sort(
    (a, b) =>
      order[a.kind] - order[b.kind] ||
      a.publisher.localeCompare(b.publisher) ||
      a.url.localeCompare(b.url),
  );

  // Visual ideas.
  const visualIdeas: ResearchBrief['visualIdeas'] = [];
  const placeName = topic.taxonomy.places[0]?.label ?? null;
  if (topic.taxonomy.point) {
    visualIdeas.push({
      type: 'map',
      idea: `Locator map${placeName ? ' of ' + placeName : ''} (${topic.taxonomy.point.lat.toFixed(1)}°, ${topic.taxonomy.point.lon.toFixed(1)}°)`,
      claimId: null,
    });
  }
  for (const f of facts) {
    if (f.figure && f.keyFigure)
      visualIdeas.push({
        type: 'chart',
        idea: `Chart of ${f.figure} against its usual range — ${f.when}`,
        claimId: f.claimId,
      });
  }
  if (chronology.length >= 3)
    visualIdeas.push({
      type: 'timeline',
      idea: `Timeline of ${chronology.length} dated steps`,
      claimId: null,
    });
  for (const d of topic.scorecard.dataCandidates)
    visualIdeas.push({ type: 'dataset', idea: d, claimId: null });
  const footage = topic.eventType ? FOOTAGE[topic.eventType] : undefined;
  if (footage) visualIdeas.push({ type: 'footage', idea: footage, claimId: null });

  // Dramaturgy: a suggestion, built only from usable facts.
  const lead = facts.find((f) => f.verdict === 'confirmed' && f.keyFigure) ?? facts[0];
  const forecasts = facts.filter(
    (f) => claims.find((c) => c.id === f.claimId)?.kind === 'forecast',
  );
  // Background (context) facts explain; the evidence beat is the news (139, DEC-180).
  const evidenceFacts = facts
    .filter((f) => f !== lead && !forecasts.includes(f) && f.kind !== 'context')
    .slice(0, 8);
  const dramaturgy: ResearchBrief['dramaturgy'] = [];
  if (lead)
    dramaturgy.push({
      beat: 'hook',
      text: `Open on ${lead.figure ?? 'the key fact'}: ${lead.statement} (${lead.when})`,
      claimIds: [lead.claimId],
    });
  dramaturgy.push({
    beat: 'context',
    text: `What happened and where: ${topic.label}${placeName ? ', ' + placeName : ''}.`,
    claimIds: [],
  });
  if (evidenceFacts.length)
    dramaturgy.push({
      beat: 'evidence',
      text: `Explain the mechanism with ${evidenceFacts.length} supporting facts.`,
      claimIds: evidenceFacts.map((f) => f.claimId),
    });
  const open = uncertainties.filter((u) => u.claimId !== null);
  if (open.length)
    dramaturgy.push({
      beat: 'uncertainty',
      text: `Say plainly what is not known yet (${open.length} open point${open.length === 1 ? '' : 's'}).`,
      claimIds: [...new Set(open.map((u) => u.claimId!))],
    });
  dramaturgy.push({
    beat: 'outlook',
    text: forecasts.length
      ? 'Close on the forecast, dated and attributed.'
      : 'Close on what to watch next; no forecast is backed yet.',
    claimIds: forecasts.map((f) => f.claimId),
  });

  const confirmed = facts.filter((f) => f.verdict === 'confirmed').length;
  const span =
    topic.firstPublishedAt && topic.lastPublishedAt
      ? topic.firstPublishedAt.slice(0, 10) === topic.lastPublishedAt.slice(0, 10)
        ? ` on ${day(topic.firstPublishedAt)}`
        : ` between ${day(topic.firstPublishedAt)} and ${day(topic.lastPublishedAt)}`
      : '';
  const situation =
    `${topic.label}: ${topic.itemCount} report${topic.itemCount === 1 ? '' : 's'} from ` +
    `${topic.independentOrigins} independent origin${topic.independentOrigins === 1 ? '' : 's'}${span}` +
    `${category ? ', category ' + TOPIC_CATEGORIES[category].label : ''}${placeName ? ', ' + placeName : ''}. ` +
    `${confirmed} confirmed and ${facts.length - confirmed} qualified fact${facts.length - confirmed === 1 ? '' : 's'}, ` +
    `${uncertainties.filter((u) => u.claimId).length} open point${uncertainties.filter((u) => u.claimId).length === 1 ? '' : 's'}` +
    `${notUsed.length ? ', ' + notUsed.length + ' claim' + (notUsed.length === 1 ? '' : 's') + ' not used (blocked)' : ''}.`;

  const issues: string[] = [];
  if (facts.length < BRIEF_MIN_FACTS)
    issues.push(`only ${facts.length} usable facts; a brief needs at least ${BRIEF_MIN_FACTS}`);
  const blockedKey = claims.filter((c) => c.keyFigure && c.review.verdict === 'blocked').length;
  if (blockedKey)
    issues.push(`${blockedKey} key figure${blockedKey === 1 ? ' is' : 's are'} blocked`);
  if (!sources.some((s) => s.kind === 'primary')) issues.push('no primary source');

  return {
    schema: RESEARCH_BRIEF_SCHEMA,
    version: RESEARCH_BRIEF_VERSION,
    generatedAt,
    topic: {
      key: topic.key,
      title: topic.label,
      category,
      categoryLabel: category ? TOPIC_CATEGORIES[category].label : null,
      places: topic.taxonomy.places.map((p) => p.label),
      point: topic.taxonomy.point
        ? { lat: topic.taxonomy.point.lat, lon: topic.taxonomy.point.lon }
        : null,
      score: topic.scorecard.overall,
      recommendation: topic.scorecard.recommendation,
    },
    situation,
    chronology,
    facts,
    uncertainties,
    notUsed,
    sources,
    visualIdeas,
    dramaturgy,
    // Only sources the brief actually uses (blocked claims' sources are not cited).
    dataStand: input.dataStand.lines.filter((line) =>
      sources.some((src) => src.kind !== 'report' && line.startsWith(src.publisher + ' — ')),
    ),
    readiness: { ready: issues.length === 0, issues },
  };
}

/** Structural check for consumers (Script Studio): returns the paths that are wrong. */
export function validateResearchBrief(value: unknown): string[] {
  const errors: string[] = [];
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return ['$'];
  if (o.schema !== RESEARCH_BRIEF_SCHEMA) errors.push('schema');
  for (const k of ['version', 'generatedAt', 'situation'] as const)
    if (typeof o[k] !== 'string') errors.push(k);
  for (const k of [
    'chronology',
    'facts',
    'uncertainties',
    'notUsed',
    'sources',
    'visualIdeas',
    'dramaturgy',
    'dataStand',
  ] as const)
    if (!Array.isArray(o[k])) errors.push(k);
  const topic = o.topic as Record<string, unknown> | undefined;
  if (!topic || typeof topic.key !== 'string' || typeof topic.title !== 'string')
    errors.push('topic');
  if (Array.isArray(o.facts)) {
    if (o.facts.length > BRIEF_MAX_FACTS) errors.push('facts.length');
    o.facts.forEach((f: Record<string, unknown>, i) => {
      if (
        typeof f?.claimId !== 'string' ||
        typeof f.statement !== 'string' ||
        typeof f.when !== 'string'
      )
        errors.push(`facts[${i}]`);
      else if (f.verdict !== 'confirmed' && f.verdict !== 'qualified')
        errors.push(`facts[${i}].verdict`);
      else if (!Array.isArray(f.sources) || !f.sources.length) errors.push(`facts[${i}].sources`);
    });
  }
  const r = o.readiness as Record<string, unknown> | undefined;
  if (!r || typeof r.ready !== 'boolean' || !Array.isArray(r.issues)) errors.push('readiness');
  return errors;
}

/** Human-readable Markdown rendering of a brief. */
export function researchBriefMarkdown(b: ResearchBrief): string {
  const lines: string[] = [];
  lines.push(`# Research brief: ${b.topic.title}`, '');
  lines.push(`_${b.schema} · ${b.version} · generated ${b.generatedAt}_`, '');
  lines.push(
    b.readiness.ready
      ? '**Ready for Script Studio.**'
      : `**Not ready:** ${b.readiness.issues.join('; ')}.`,
    '',
  );
  lines.push('## Situation', '', b.situation, '');
  lines.push('## Chronology', '');
  for (const e of b.chronology)
    lines.push(
      `- ${day(e.at)} — ${e.kind === 'observation' ? 'observed: ' : ''}${e.text}${e.source ? ` (${e.source})` : ''}`,
    );
  lines.push('', `## Key facts (${b.facts.length})`, '');
  b.facts.forEach((f, i) => {
    lines.push(
      `${i + 1}. ${f.statement}${f.figure ? ` **${f.figure}**` : ''} — ${f.when} _(${f.verdict})_`,
    );
    for (const s of f.sources)
      lines.push(`   - ${s.kind}: ${s.publisher}, ${s.locator} <${s.url}>`);
    for (const c of f.caveats) lines.push(`   - caveat: ${c}`);
  });
  lines.push('', '## Open questions', '');
  if (!b.uncertainties.length) lines.push('- None recorded.');
  for (const u of b.uncertainties) lines.push(`- ${u.text}`);
  if (b.notUsed.length) {
    lines.push('', '## Not used (blocked)', '');
    for (const n of b.notUsed) lines.push(`- "${n.statement}" — ${n.reasons.join('; ')}`);
  }
  lines.push('', '## Sources', '');
  for (const s of b.sources) lines.push(`- ${s.kind}: ${s.publisher} <${s.url}>`);
  lines.push('', '## Visual ideas', '');
  for (const v of b.visualIdeas) lines.push(`- ${v.type}: ${v.idea}`);
  lines.push('', '## Possible dramaturgy', '');
  for (const d of b.dramaturgy) lines.push(`- **${d.beat}**: ${d.text}`);
  if (b.dataStand.length) {
    lines.push('', '## Data as of', '');
    for (const l of b.dataStand) lines.push(`- ${l}`);
  }
  return lines.join('\n') + '\n';
}
