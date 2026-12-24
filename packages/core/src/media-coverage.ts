import type { MediaKind } from './media-assets.js';
import type { ProjectRightsStatus } from './project-rights.js';
import { SHOT_SECONDS, type ScenePlan, type SceneSegment } from './scene-media-search.js';

/**
 * Roadmap 109 (DEC-159): the MediaCoverage report. For every scene of the approved script it
 * shows the shots needed, the matching project media (104) with their total length, quality
 * problems, repetitions and duplicate files. A footage or still scene with fewer matching media
 * than shots is a gap; it blocks the render checklist until a deliberate fallback is documented
 * for exactly that scene motif. Pure functions: the database collects the rows.
 */
export const MEDIA_COVERAGE_VERSION = 'media-coverage-109-v1';
export const MIN_WIDTH = 1280;
export const MIN_HEIGHT = 720;

export const coverageFallbackKinds = [
  'variant',
  'generated_graphic',
  'repeat_clip',
  'longer_shots',
  'continue_clip',
] as const;
export type CoverageFallbackKind = (typeof coverageFallbackKinds)[number];
export const FALLBACK_LABELS: Record<CoverageFallbackKind, string> = {
  variant: 'Use the scene variant from the script',
  generated_graphic: 'Renderer-built still or graphic',
  repeat_clip: 'Repeat a clip of this scene on purpose',
  longer_shots: 'Fewer, longer shots',
  continue_clip: 'Let the clip of the neighbouring scene run on (footage is scarce)',
};

export type CoverageAssetInput = {
  id: string;
  kind: MediaKind;
  title: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  fileSha256: string | null;
  rights: ProjectRightsStatus;
};

/** The latest fallback note per scene; it only holds for the subject it was written for. */
export type CoverageFallback = {
  segmentId: string;
  subject: string;
  kind: CoverageFallbackKind | 'withdrawn';
  reason: string;
  revision: number;
  createdAt: string;
};

export type AssetIssue =
  'low_resolution' | 'portrait' | 'too_short' | 'rights_pending' | 'rights_blocked';

export type CoverageScene = {
  segmentId: string;
  section: string;
  kind: string | null;
  subject: string | null;
  durationSeconds: number;
  shotSeconds: number | null;
  shotsNeeded: number;
  /** Seconds the matching media can fill (video length, stills one shot each). */
  availableSeconds: number;
  clips: {
    id: string;
    kind: MediaKind;
    title: string;
    seconds: number | null;
    rights: ProjectRightsStatus;
    issues: AssetIssue[];
    /** Other scenes this item also matches. */
    alsoIn: string[];
    /** Other project items with the same file (SHA-256). */
    sameFileAs: string[];
  }[];
  gap: number;
  status: 'covered' | 'gap' | 'fallback' | 'generated' | 'no_intent';
  fallback: CoverageFallback | null;
  /** A fallback written for an earlier motif of this scene; it no longer applies. */
  outdatedFallback: boolean;
  warnings: string[];
};

export type MediaCoverageReport = {
  version: typeof MEDIA_COVERAGE_VERSION;
  scriptVersion: number;
  scriptHash: string;
  scenes: CoverageScene[];
  summary: {
    scenes: number;
    searchable: number;
    covered: number;
    gaps: number;
    fallbacks: number;
    warnings: number;
    repeated: number;
    duplicateFiles: number;
  };
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function assetIssues(a: CoverageAssetInput, shotSeconds: number | null): AssetIssue[] {
  const issues: AssetIssue[] = [];
  if (a.width && a.height && (a.width < MIN_WIDTH || a.height < MIN_HEIGHT))
    issues.push('low_resolution');
  if (a.width && a.height && a.height > a.width) issues.push('portrait');
  if (
    a.kind === 'video' &&
    shotSeconds &&
    a.durationMs !== null &&
    a.durationMs < shotSeconds * 1000
  )
    issues.push('too_short');
  if (a.rights === 'pending') issues.push('rights_pending');
  if (a.rights === 'blocked') issues.push('rights_blocked');
  return issues;
}

/** Builds the report from the 108 scene plan, the scene rows, the project media and fallbacks. */
export function mediaCoverage(input: {
  plan: ScenePlan;
  segments: readonly SceneSegment[];
  assets: readonly CoverageAssetInput[];
  fallbacks: readonly CoverageFallback[];
}): MediaCoverageReport {
  const byId = new Map(input.assets.map((a) => [a.id, a]));
  const tempo = new Map(input.segments.map((s) => [s.segmentId, s.visualIntent?.tempo ?? null]));
  const fallbacks = new Map(input.fallbacks.map((f) => [f.segmentId, f]));
  const scenesOf = new Map<string, string[]>();
  for (const need of input.plan.needs)
    for (const id of need.matchingAssetIds)
      scenesOf.set(id, [...(scenesOf.get(id) ?? []), need.segmentId]);
  const bySha = new Map<string, string[]>();
  for (const a of input.assets)
    if (a.fileSha256) bySha.set(a.fileSha256, [...(bySha.get(a.fileSha256) ?? []), a.id]);

  const scenes: CoverageScene[] = input.plan.needs.map((need) => {
    const t = tempo.get(need.segmentId);
    const shotSeconds = need.skipped || !t ? null : SHOT_SECONDS[t];
    const clips = need.matchingAssetIds
      .map((id) => byId.get(id))
      .filter((a): a is CoverageAssetInput => !!a)
      .map((a) => ({
        id: a.id,
        kind: a.kind,
        title: a.title,
        seconds: a.kind === 'video' && a.durationMs !== null ? a.durationMs / 1000 : null,
        rights: a.rights,
        issues: assetIssues(a, shotSeconds),
        alsoIn: (scenesOf.get(a.id) ?? []).filter((s) => s !== need.segmentId),
        sameFileAs: a.fileSha256 ? (bySha.get(a.fileSha256) ?? []).filter((x) => x !== a.id) : [],
      }));
    const availableSeconds = clips.reduce(
      (sum, c) => sum + (c.kind === 'video' ? (c.seconds ?? 0) : (shotSeconds ?? 0)),
      0,
    );
    const recorded = fallbacks.get(need.segmentId) ?? null;
    const valid =
      recorded && recorded.kind !== 'withdrawn' && recorded.subject === need.subject
        ? recorded
        : null;
    const warnings: string[] = [];
    if (!need.skipped) {
      if (need.gap > 0)
        warnings.push(
          `Needs ${plural(need.shotsNeeded, 'shot', 'shots')}, ${plural(clips.length, 'matching item', 'matching items')} in the project`,
        );
      else if (availableSeconds < need.durationSeconds)
        warnings.push(
          `The matching media fill ${availableSeconds.toFixed(1)} s of ${need.durationSeconds.toFixed(1)} s`,
        );
      const issueCount = (i: AssetIssue) => clips.filter((c) => c.issues.includes(i)).length;
      const quality: [AssetIssue, string, string][] = [
        ['low_resolution', 'item below 1280×720', 'items below 1280×720'],
        ['portrait', 'portrait item', 'portrait items'],
        ['too_short', 'clip shorter than one shot', 'clips shorter than one shot'],
        ['rights_blocked', 'item blocked for this project', 'items blocked for this project'],
        ['rights_pending', 'item without project rights yet', 'items without project rights yet'],
      ];
      for (const [issue, one, many] of quality) {
        const n = issueCount(issue);
        if (n) warnings.push(plural(n, one, many));
      }
      const repeated = clips.filter((c) => c.alsoIn.length).length;
      if (repeated)
        warnings.push(`${plural(repeated, 'item also matches', 'items also match')} other scenes`);
      const dup = clips.filter((c) => c.sameFileAs.length).length;
      if (dup)
        warnings.push(`${plural(dup, 'item is', 'items are')} the same file as another item`);
    }
    const status: CoverageScene['status'] = need.skipped
      ? need.skipped
      : need.gap === 0
        ? 'covered'
        : valid
          ? 'fallback'
          : 'gap';
    return {
      segmentId: need.segmentId,
      section: need.section,
      kind: need.kind,
      subject: need.subject,
      durationSeconds: need.durationSeconds,
      shotSeconds,
      shotsNeeded: need.shotsNeeded,
      availableSeconds: Math.round(availableSeconds * 10) / 10,
      clips,
      gap: need.gap,
      status,
      fallback: valid,
      outdatedFallback: !!recorded && recorded.kind !== 'withdrawn' && !valid,
      warnings,
    };
  });
  const searchable = scenes.filter((s) => s.status !== 'generated' && s.status !== 'no_intent');
  const repeatedIds = new Set(
    scenes.flatMap((s) => s.clips.filter((c) => c.alsoIn.length).map((c) => c.id)),
  );
  const duplicateIds = new Set(
    scenes.flatMap((s) => s.clips.filter((c) => c.sameFileAs.length).map((c) => c.id)),
  );
  return {
    version: MEDIA_COVERAGE_VERSION,
    scriptVersion: input.plan.scriptVersion,
    scriptHash: input.plan.scriptHash,
    scenes,
    summary: {
      scenes: scenes.length,
      searchable: searchable.length,
      covered: searchable.filter((s) => s.status === 'covered').length,
      gaps: searchable.filter((s) => s.status === 'gap').length,
      fallbacks: searchable.filter((s) => s.status === 'fallback').length,
      warnings: searchable.reduce((n, s) => n + s.warnings.length, 0),
      repeated: repeatedIds.size,
      duplicateFiles: duplicateIds.size,
    },
  };
}

export type CoverageFallbackInput = {
  segmentId: string;
  kind: CoverageFallbackKind | 'withdrawn';
  reason: string;
};

/** Validates `{ segmentId, kind, reason }` for a fallback note. */
export function parseCoverageFallback(
  json: unknown,
): { ok: true; value: CoverageFallbackInput } | { ok: false; field: string; message: string } {
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return { ok: false, field: 'body', message: 'Expected { segmentId, kind, reason }' };
  const o = json as Record<string, unknown>;
  if (Object.keys(o).sort().join() !== 'kind,reason,segmentId')
    return { ok: false, field: 'body', message: 'Expected exactly { segmentId, kind, reason }' };
  if (typeof o.segmentId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(o.segmentId))
    return { ok: false, field: 'segmentId', message: 'Invalid scene identifier' };
  const kinds: readonly string[] = [...coverageFallbackKinds, 'withdrawn'];
  if (typeof o.kind !== 'string' || !kinds.includes(o.kind))
    return {
      ok: false,
      field: 'kind',
      message:
        'Kind must be variant, generated_graphic, repeat_clip, longer_shots, continue_clip or withdrawn',
    };
  const reason = typeof o.reason === 'string' ? o.reason.trim() : '';
  if (reason.length < 10 || reason.length > 500)
    return { ok: false, field: 'reason', message: 'Explain the decision in 10 to 500 characters' };
  return {
    ok: true,
    value: { segmentId: o.segmentId, kind: o.kind as CoverageFallbackInput['kind'], reason },
  };
}
