import { mediaKinds, PROVIDER_PATTERN, type MediaKind } from './media-assets.js';

/**
 * Roadmap 104: the media gallery of studio step 4. Library assets are filtered by text,
 * provider, kind, resolution, film rights status and the project's decision; several can be
 * approved, rejected or removed for one project at once. A project decision is an editorial
 * choice: it never clears rights. The rights gate (097) stays the only gate for the film.
 */
export const MEDIA_GALLERY_VERSION = 'media-gallery-104-v1';

export const galleryResolutions = ['any', 'hd', 'full_hd', 'uhd'] as const;
export type GalleryResolution = (typeof galleryResolutions)[number];
/** Shorter picture edge in pixels (portrait and landscape count the same). */
export const RESOLUTION_MIN_EDGE: Record<GalleryResolution, number> = {
  any: 0,
  hd: 720,
  full_hd: 1080,
  uhd: 2160,
};
export const RESOLUTION_LABELS: Record<GalleryResolution, string> = {
  any: 'Any resolution',
  hd: '720p or more',
  full_hd: '1080p or more',
  uhd: '4K or more',
};

export const galleryRights = ['any', 'cleared', 'unreviewed', 'blocked', 'rejected'] as const;
export type GalleryRights = (typeof galleryRights)[number];
export const RIGHTS_FILTER_LABELS: Record<GalleryRights, string> = {
  any: 'Any rights status',
  cleared: 'Cleared for the film',
  unreviewed: 'Rights not reviewed',
  blocked: 'Rights blocked',
  rejected: 'Rights rejected',
};

export const projectMediaDecisions = ['approved', 'rejected'] as const;
export type ProjectMediaDecision = (typeof projectMediaDecisions)[number];

export const galleryDecisions = ['any', 'open', 'approved', 'rejected'] as const;
export type GalleryDecision = (typeof galleryDecisions)[number];
export const DECISION_FILTER_LABELS: Record<GalleryDecision, string> = {
  any: 'Any decision',
  open: 'Not decided',
  approved: 'Approved for this project',
  rejected: 'Rejected for this project',
};

export type GalleryQuery = {
  q: string | null;
  kind: MediaKind | null;
  provider: string | null;
  resolution: GalleryResolution;
  rights: GalleryRights;
  decision: GalleryDecision;
};

export const GALLERY_LIMIT = 200;
export const DECISION_BATCH_LIMIT = 50;
export const DECISION_NOTE_LIMIT = 500;

type Parsed<T> = { ok: true; value: T } | { ok: false; field: string; message: string };

const ALLOWED = ['q', 'kind', 'provider', 'resolution', 'rights', 'decision'];
const fail = (field: string, message: string) => ({ ok: false as const, field, message });

/** Strips controls, folds whitespace; null for empty. */
export function galleryText(raw: string) {
  const text = raw
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length ? text : null;
}

/** The subset of URLSearchParams used here (core has no DOM types). */
export type QueryParams = {
  keys(): Iterable<string>;
  get(key: string): string | null;
  getAll(key: string): string[];
};

export function parseGalleryQuery(params: QueryParams): Parsed<GalleryQuery> {
  for (const key of new Set(params.keys())) {
    if (!ALLOWED.includes(key)) return fail('query', 'Unsupported query parameter');
    if (params.getAll(key).length > 1) return fail(key, 'Repeated query parameter');
  }
  const raw = params.get('q') ?? '';
  if (raw.length > 100) return fail('q', 'Search text must be at most 100 characters');
  const kind = params.get('kind');
  if (kind !== null && !mediaKinds.includes(kind as MediaKind))
    return fail('kind', 'Unknown media kind');
  const provider = params.get('provider');
  if (provider !== null && !PROVIDER_PATTERN.test(provider))
    return fail('provider', 'Invalid provider');
  const pick = <T extends string>(key: string, values: readonly T[]) => {
    const v = params.get(key);
    return v === null ? values[0]! : values.includes(v as T) ? (v as T) : null;
  };
  const resolution = pick('resolution', galleryResolutions);
  if (!resolution) return fail('resolution', 'Unknown resolution filter');
  const rights = pick('rights', galleryRights);
  if (!rights) return fail('rights', 'Unknown rights filter');
  const decision = pick('decision', galleryDecisions);
  if (!decision) return fail('decision', 'Unknown decision filter');
  return {
    ok: true,
    value: {
      q: galleryText(raw),
      kind: kind as MediaKind | null,
      provider,
      resolution,
      rights,
      decision,
    },
  };
}

export type MediaDecisionInput = {
  assetIds: string[];
  /** `remove` takes the assets out of the project again (no decision). */
  decision: ProjectMediaDecision | 'remove';
  note: string | null;
};

const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

export function parseMediaDecisionInput(value: unknown): Parsed<MediaDecisionInput> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return fail('body', 'Expected { assetIds, decision, note? }');
  const json = value as Record<string, unknown>;
  const keys = Object.keys(json);
  if (keys.some((k) => !['assetIds', 'decision', 'note'].includes(k)))
    return fail('body', 'Unexpected field');
  const ids = json.assetIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > DECISION_BATCH_LIMIT)
    return fail('assetIds', `Select 1 to ${DECISION_BATCH_LIMIT} assets`);
  if (ids.some((id) => typeof id !== 'string' || !UUID.test(id)))
    return fail('assetIds', 'Invalid asset identifier');
  if (new Set(ids).size !== ids.length) return fail('assetIds', 'Repeated asset identifier');
  const decision = json.decision;
  if (decision !== 'approved' && decision !== 'rejected' && decision !== 'remove')
    return fail('decision', 'Decision must be approved, rejected or remove');
  let note: string | null = null;
  if (json.note !== undefined && json.note !== null) {
    if (typeof json.note !== 'string') return fail('note', 'Note must be text');
    note = galleryText(json.note);
    if (note && note.length > DECISION_NOTE_LIMIT)
      return fail('note', `Note must be at most ${DECISION_NOTE_LIMIT} characters`);
  }
  if (decision === 'remove' && note) return fail('note', 'Removing takes no note');
  return { ok: true, value: { assetIds: ids as string[], decision, note } };
}

/** 4K / 1080p / 720p / SD by the shorter edge; null without dimensions. */
export function resolutionLabel(width: number | null, height: number | null) {
  if (!width || !height) return null;
  const edge = Math.min(width, height);
  return edge >= 2160 ? '4K' : edge >= 1080 ? '1080p' : edge >= 720 ? '720p' : 'SD';
}

export function meetsResolution(
  width: number | null,
  height: number | null,
  filter: GalleryResolution,
) {
  if (filter === 'any') return true;
  if (!width || !height) return false;
  return Math.min(width, height) >= RESOLUTION_MIN_EDGE[filter];
}

/** "1:23" for durations; null without one. */
export function durationLabel(ms: number | null) {
  if (!ms) return null;
  const s = Math.max(1, Math.round(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
