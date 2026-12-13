// Roadmap 051: scene types (visual types) and the fallback hierarchy.
// Every scene gets a main and a substitute visualisation. Both are checked: asset types go
// through the 054 ranker gates (rights, viewing, quality, resolution, length, motif);
// our own graphics need data references; the text card is the last resort and needs nothing external.
import { selectAsset } from './asset-ranker.mjs';

/** The five visual types (docs/video/scene-taxonomy.md) and the shot kinds that render them (049). */
export const VISUAL_TYPES = Object.freeze({
  cinematic_footage: {
    shotKinds: ['footage_fullscreen', 'footage_with_overlay', 'breathing_video'],
    source: 'asset',
  },
  scientific_animation: {
    shotKinds: ['footage_fullscreen', 'footage_with_overlay'],
    source: 'asset',
  },
  animated_data: { shotKinds: ['footage_with_overlay', 'map'], source: 'asset' },
  earth_map: { shotKinds: ['map'], source: 'asset' },
  documentary_graphics: { shotKinds: ['infographic'], source: 'data' },
});

/** Last resort: a text card (≤ 5 s, one sentence). Needs no media and no data. */
export const LAST_RESORT = 'text_card';

/**
 * Acceptable substitutes per main type, best first. A substitute keeps the scene's statement:
 * footage → animation of the same event → map of where it happens → own graphic;
 * data → map → own graphic built from the same numbers.
 */
export const FALLBACKS = Object.freeze({
  cinematic_footage: ['scientific_animation', 'earth_map', 'documentary_graphics'],
  scientific_animation: ['cinematic_footage', 'animated_data', 'documentary_graphics'],
  animated_data: ['earth_map', 'documentary_graphics'],
  earth_map: ['animated_data', 'documentary_graphics'],
  documentary_graphics: [],
});

const typeOf = (catalog) => new Map((catalog?.items ?? []).map((x) => [x.id, x.visualType]));

/** Tries one visual type for a need; returns a checked visualisation or why it is not possible. */
function tryType(type, need, candidates, types, options, exclude = []) {
  if (type === LAST_RESORT)
    return {
      type,
      shotKind: 'text_card',
      text: need.title ?? need.id,
      checked: true,
      why: 'text card: no external media or data',
    };
  if (VISUAL_TYPES[type].source === 'data') {
    return need.dataRefs?.length
      ? {
          type,
          shotKind: 'infographic',
          dataRefs: need.dataRefs,
          checked: true,
          why: `own graphic from ${need.dataRefs.join(', ')}`,
        }
      : { type, checked: false, why: 'no data references for an own graphic' };
  }
  const pool = candidates.filter((c) => types.get(c.id) === type && !exclude.includes(c.id));
  if (!pool.length) return { type, checked: false, why: `no ${type} clip in the catalog` };
  const r = selectAsset(need, pool, options);
  if (r.status === 'selected')
    return {
      type,
      shotKind: VISUAL_TYPES[type].shotKinds[0],
      assetId: r.assetId,
      checked: true,
      why: r.why,
      ...(r.approvals ? { approvals: r.approvals } : {}),
    };
  return {
    type,
    checked: false,
    why:
      r.status === 'needs_approval'
        ? `proposal ${r.proposal} needs approval: ${r.openGates.map((g) => g.gate).join('+')}`
        : r.why,
    ...(r.proposal ? { proposal: r.proposal } : {}),
  };
}

/**
 * Main and substitute visualisation for one scene.
 * need: { id, title?, motifs, place?, period?, seconds, dataRefs?, mainType? }
 * The main type is the storyboard's (`mainType`) or the type of the best checked clip.
 */
export function describeVisuals(need, candidates, catalog, options = {}) {
  const types = typeOf(catalog);
  let mainType = need.mainType;
  if (!mainType) {
    const best = selectAsset(
      need,
      candidates.filter((c) => types.has(c.id)),
      options,
    );
    mainType =
      best.status === 'selected'
        ? types.get(best.assetId)
        : need.dataRefs?.length
          ? 'documentary_graphics'
          : LAST_RESORT;
  }
  const main = tryType(mainType, need, candidates, types, options);
  const tried = [];
  let fallback = null;
  // First substitute: another checked clip of the same type; then the hierarchy; then the text card.
  const sameType = VISUAL_TYPES[mainType]?.source === 'asset' ? [mainType] : [];
  for (const type of [...sameType, ...(FALLBACKS[mainType] ?? []), LAST_RESORT]) {
    const option = tryType(
      type,
      need,
      candidates,
      types,
      options,
      main.assetId ? [main.assetId] : [],
    );
    if (option.checked) {
      fallback = option;
      break;
    }
    tried.push(option);
  }
  // Never empty: the text card always exists; with a text-card main there is no lower level.
  if (!fallback && mainType === LAST_RESORT)
    fallback = {
      type: LAST_RESORT,
      shotKind: 'text_card',
      text: need.title ?? need.id,
      checked: true,
      why: 'text card is already the last resort',
    };
  return { needId: need.id, main, fallback, skipped: tried, ok: main.checked && fallback.checked };
}
