import type { CoverageAssetInput } from './media-coverage.js';
import { SHOT_SECONDS, type ScenePlan, type SceneSegment } from './scene-media-search.js';

/**
 * Roadmap 110 (DEC-160): the media selection per scene (MediaSelectionVersion). For every footage
 * or still scene of the approved script, the project media (104) are ranked by motif fit,
 * technical quality and project rights (106). The editor assigns, rejects and marks favourites
 * per scene and can confirm a scene. The automatic preselection only fills scenes that are
 * neither confirmed nor assigned by hand, never uses rejected items and puts favourites first:
 * it never overrides a deliberate selection. Every change is a new, immutable version.
 */
export const MEDIA_SELECTION_VERSION = 'media-selection-110-v1';
export const MAX_SCENE_ITEMS = 24;

export type SceneSelection = {
  /** Assigned project media in playing order. */
  assigned: string[];
  rejected: string[];
  favorites: string[];
  /** A confirmed scene is never changed by the automatic preselection. */
  confirmed: boolean;
  /** Who set the current assignment: the preselection or the editor. */
  source: 'auto' | 'manual';
};

export type MediaSelection = Record<string, SceneSelection>;

export type SelectionReason =
  | 'motif_match'
  | 'motif_partial'
  | 'no_motif_match'
  | 'full_hd'
  | 'hd'
  | 'low_resolution'
  | 'landscape'
  | 'portrait'
  | 'long_enough'
  | 'too_short'
  | 'rights_approved'
  | 'rights_pending'
  | 'rights_blocked'
  | 'favorite';

export type SceneOption = {
  assetId: string;
  kind: CoverageAssetInput['kind'];
  title: string;
  score: number;
  motif: number;
  quality: number;
  rights: number;
  reasons: SelectionReason[];
  matches: boolean;
  usable: boolean;
};

const EMPTY: SceneSelection = {
  assigned: [],
  rejected: [],
  favorites: [],
  confirmed: false,
  source: 'auto',
};

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );

/**
 * Ranks the project media for one scene: motif 0–50 (share of the scene keywords in the title,
 * full marks for the 108 match), quality 0–30 (resolution, landscape, clip length against one
 * shot) and rights 0–20 (approved 20, pending 5, blocked 0 and never usable).
 */
export function rankSceneOptions(input: {
  need: ScenePlan['needs'][number];
  segment: SceneSegment | undefined;
  assets: readonly CoverageAssetInput[];
  favorites?: readonly string[];
}): SceneOption[] {
  const { need } = input;
  if (need.skipped) return [];
  const kinds = need.kind === 'footage' ? ['video', 'image'] : ['image'];
  const tempo = input.segment?.visualIntent?.tempo ?? 'medium';
  const shotMs = SHOT_SECONDS[tempo] * 1000;
  const kw = need.keywords.map((k) => k.toLowerCase());
  const favorites = new Set(input.favorites ?? []);
  const options = input.assets
    .filter((a) => kinds.includes(a.kind))
    .map((a): SceneOption => {
      const reasons: SelectionReason[] = [];
      const matches = need.matchingAssetIds.includes(a.id);
      const title = words(a.title);
      const share = kw.length ? kw.filter((k) => title.has(k)).length / kw.length : 0;
      const motif = matches ? Math.max(35, Math.round(50 * share)) : Math.round(30 * share);
      reasons.push(matches ? 'motif_match' : share > 0 ? 'motif_partial' : 'no_motif_match');
      let quality = 0;
      const add = (points: number, reason: SelectionReason) => {
        quality += points;
        reasons.push(reason);
      };
      if (a.width && a.height) {
        if (a.width >= 1920 && a.height >= 1080) add(15, 'full_hd');
        else if (a.width >= 1280 && a.height >= 720) add(10, 'hd');
        else add(0, 'low_resolution');
        add(a.width >= a.height ? 5 : 0, a.width >= a.height ? 'landscape' : 'portrait');
      }
      if (a.kind === 'video' && a.durationMs !== null) {
        if (a.durationMs >= shotMs) add(10, 'long_enough');
        else add(0, 'too_short');
      } else if (a.kind === 'image') quality += 10;
      const rights = a.rights === 'approved' ? 20 : a.rights === 'pending' ? 5 : 0;
      reasons.push(
        a.rights === 'approved'
          ? 'rights_approved'
          : a.rights === 'pending'
            ? 'rights_pending'
            : 'rights_blocked',
      );
      if (favorites.has(a.id)) reasons.push('favorite');
      return {
        assetId: a.id,
        kind: a.kind,
        title: a.title,
        score: Math.min(100, motif + quality + rights),
        motif,
        quality,
        rights,
        reasons,
        matches,
        usable: a.rights !== 'blocked',
      };
    });
  // DEC-191: a footage scene needs a video; videos come before photos (favourites first).
  const video = (o: SceneOption) => Number(need.kind === 'footage' && o.kind === 'video');
  return options.sort(
    (x, y) =>
      Number(favorites.has(y.assetId)) - Number(favorites.has(x.assetId)) ||
      video(y) - video(x) ||
      y.score - x.score ||
      x.assetId.localeCompare(y.assetId),
  );
}

/** The scene's current state, or an empty one. */
export function sceneSelection(selection: MediaSelection, segmentId: string): SceneSelection {
  const s = selection[segmentId];
  return s ? { ...s } : { ...EMPTY };
}

/**
 * Automatic preselection. Confirmed scenes and scenes the editor assigned by hand are copied
 * unchanged. For the others (filled by an earlier preselection, or empty) it assigns as
 * many items as the scene needs shots: favourites first, then by score; only items that match
 * the motif or are favourites, never rejected or rights-blocked items. Returns the new
 * selection and the scenes it changed.
 */
export function autoPreselect(input: {
  plan: ScenePlan;
  segments: readonly SceneSegment[];
  assets: readonly CoverageAssetInput[];
  current: MediaSelection;
}): { selection: MediaSelection; changed: string[]; kept: string[] } {
  const selection: MediaSelection = {};
  const changed: string[] = [];
  const kept: string[] = [];
  for (const [id, s] of Object.entries(input.current)) selection[id] = { ...s };
  for (const need of input.plan.needs) {
    if (need.skipped) continue;
    const prev = sceneSelection(input.current, need.segmentId);
    // Confirmed scenes and the editor's own assignments are never touched.
    if (prev.confirmed || prev.source === 'manual') {
      kept.push(need.segmentId);
      continue;
    }
    const rejected = new Set(prev.rejected);
    const favorites = new Set(prev.favorites);
    const picks = rankSceneOptions({
      need,
      segment: input.segments.find((s) => s.segmentId === need.segmentId),
      assets: input.assets,
      favorites: prev.favorites,
    })
      .filter((o) => o.usable && !rejected.has(o.assetId))
      .filter((o) => o.matches || favorites.has(o.assetId))
      .slice(0, need.shotsNeeded)
      .map((o) => o.assetId);
    const next: SceneSelection = { ...prev, assigned: picks, source: 'auto' };
    if (prev.assigned.join() !== picks.join()) changed.push(need.segmentId);
    selection[need.segmentId] = next;
  }
  return { selection, changed, kept };
}

export type SceneSelectionInput = {
  segmentId: string;
  assigned: string[];
  rejected: string[];
  favorites: string[];
  confirmed: boolean;
  expectedVersion: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Validates a manual change of one scene. */
export function parseSceneSelection(
  json: unknown,
): { ok: true; value: SceneSelectionInput } | { ok: false; field: string; message: string } {
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return { ok: false, field: 'body', message: 'Expected a scene selection object' };
  const o = json as Record<string, unknown>;
  const keys = 'assigned,confirmed,expectedVersion,favorites,rejected,segmentId';
  if (Object.keys(o).sort().join() !== keys)
    return {
      ok: false,
      field: 'body',
      message:
        'Expected exactly { segmentId, assigned, rejected, favorites, confirmed, expectedVersion }',
    };
  if (typeof o.segmentId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(o.segmentId))
    return { ok: false, field: 'segmentId', message: 'Invalid scene identifier' };
  const lists: Record<string, string[]> = {};
  for (const field of ['assigned', 'rejected', 'favorites'] as const) {
    const v = o[field];
    if (
      !Array.isArray(v) ||
      v.length > MAX_SCENE_ITEMS ||
      v.some((x) => typeof x !== 'string' || !UUID.test(x)) ||
      new Set(v).size !== v.length
    )
      return {
        ok: false,
        field,
        message: `${field} must be a list of up to ${MAX_SCENE_ITEMS} distinct media ids`,
      };
    lists[field] = (v as string[]).map((x) => x.toLowerCase());
  }
  if (lists.assigned!.some((id) => lists.rejected!.includes(id)))
    return { ok: false, field: 'rejected', message: 'An item cannot be assigned and rejected' };
  if (typeof o.confirmed !== 'boolean')
    return { ok: false, field: 'confirmed', message: 'confirmed must be true or false' };
  if (
    typeof o.expectedVersion !== 'number' ||
    !Number.isInteger(o.expectedVersion) ||
    o.expectedVersion < 0
  )
    return { ok: false, field: 'expectedVersion', message: 'expectedVersion must be a number' };
  return {
    ok: true,
    value: {
      segmentId: o.segmentId,
      assigned: lists.assigned!,
      rejected: lists.rejected!,
      favorites: lists.favorites!,
      confirmed: o.confirmed,
      expectedVersion: o.expectedVersion,
    },
  };
}
