#!/usr/bin/env node
// Roadmap 063: build the Scene-Director document of the ~9-minute hurricane film
// from the shot plan (docs/film/hurricanes-9min-shots.json) and the MEASURED
// narration timing (053: audio is the master timeline). Cuts fall into speech
// pauses; every shot is checked against the private source length.
// Usage: node scripts/build-scene-063.mjs TIMING.json OUT.scene.json
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => JSON.parse(readFileSync(new URL(p, `file://${repo}`), 'utf8'));

/** Private source lengths in seconds (rights manifests + VPS preflight). */
export const SOURCE_SECONDS = Object.freeze({
  'brand-intro': 2.5, 'brand-outro': 6, 'P60-VID-001': 27.84, 'P60-VID-003': 34.83, 'P60-VID-005': 17.48,
  'V2-VID-SVS5683-ELNINO-SSTA': 20.02, 'V2-VID-CIRA-POLO-RI': 7.61, 'V2-VID-SVS5681-POLO-GPM': 103.37,
  'F063-K1-SVS5131-IAN': 25.57, 'F063-K2-SVS5401-MILTON': 48.37, 'F063-K3-SVS4933-IDA': 48.4, 'F063-K4-SVS5575-ERIN': 19.2,
  'F063-K5-SVS5425-OCEANTEMP': 316.77, 'F063-K6-SVS5538-SWOT': 113.37, 'F063-K7-SVS5688-ELNINO': 30,
  'F063-K8-SVS4456-GLOBALHAWK': 38.6, 'F063-K9-SVS5181-OTIS': 48.37, 'F063-K10-SVS5611-SEALEVEL': 20, 'F063-K11-SVS5377-TRACKS': 35.03,
  'F063-K12-SVS5600-SST23Y': 143.18, 'F063-K13-SVS5129-CALVIN': 48.37, 'F063-K14-SVS5146-IDALIA': 48.37, 'F063-K15-SVS5390-HELENE-TROPICS': 31.7,
  'F063-K16-SVS5576-ERIN-TROPICS': 28.5, 'F063-K17-SVS5394-GULFDIVE': 55.1, 'F063-K18-SVS5158-IDALIA-WINDS': 48.03, 'F063-K19-SVS4674-JOHN': 50.2,
  'F063-K20-SVS5603-GISTEMP': 60,
});
/** Assets whose opening needs no skipping under `minIn` (checked on the contact sheet: no title card). */
export const EARLY_OK = Object.freeze(new Set(['V2-VID-CIRA-POLO-RI']));
/**
 * Owner rule (07.12.2026): the last seconds of an external clip may carry a foreign
 * logo/end card, so they are never used. Shot plans opt in with `tailGuard`
 * (seconds); brand clips are ours and exempt.
 */
export const TAIL_GUARD_S = 3;
/** Earliest usable second per source (manifest `usable_from_s`, e.g. K1 CIRA opening). */
export const USABLE_FROM = Object.freeze({ 'F063-K1-SVS5131-IAN': 5 });

const EXTRA_SOURCES = [
  { id: 'noaa-forecasting', kind: 'web', publisher: 'NOAA', title: 'Hurricane forecasting (explainer)', url: 'https://www.noaa.gov/explainers/hurricane-forecasting', checkedAt: '2026-11-27' },
  { id: 'aoml-tchp', kind: 'dataset', publisher: 'NOAA AOML', title: 'Tropical Cyclone Heat Potential', url: 'https://www.aoml.noaa.gov/phod/trinanes/HHP/', checkedAt: '2026-11-27' },
  ...[['5131', 'Hurricane Ian'], ['5401', 'Hurricane Milton'], ['4933', 'Hurricane Ida'], ['5575', 'Hurricane Erin'], ['5425', 'Perpetual Ocean 2'],
    ['5538', 'SWOT sea surface height'], ['5688', 'El Niño 2026 globes'], ['4456', 'Global Hawk / Hurricane Edouard'], ['5181', 'Hurricane Otis'],
    ['5611', 'Global Mean Sea Level 1993-2025'], ['5377', 'Accumulated Hurricane Tracks']]
    .map(([n, t]) => ({ id: `nasa-svs-${n}`, kind: 'dataset', publisher: "NASA's Scientific Visualization Studio", title: t, url: `https://svs.gsfc.nasa.gov/${n}/`, checkedAt: '2026-12-03' })),
];
/** Sources added for the V2 rework (round-2 clips); V1 stays byte-identical. */
const V2_SOURCES = [['5600', '23 Years of Sea Surface Temperature'], ['5129', 'Hurricane Calvin'], ['5146', 'Hurricane Idalia landfall'],
  ['5390', 'TROPICS tracks Hurricane Helene'], ['5576', 'TROPICS eyes Hurricane Erin'], ['5394', 'Gulf of Mexico and the Gulf Stream'],
  ['5158', 'Idalia and Franklin wind flows'], ['4674', 'Tropical Storm John'], ['5603', 'Global Temperature Anomalies 1880-2025']]
  .map(([n, t]) => ({ id: `nasa-svs-${n}`, kind: 'dataset', publisher: "NASA's Scientific Visualization Studio", title: t, url: `https://svs.gsfc.nasa.gov/${n}/`, checkedAt: '2026-12-05' }));
/** 059: the three pilot clips had credits but no source reference; added for the V2 variants (V1 stays byte-identical). */
const P60_SOURCES = Object.freeze({
  'P60-VID-001': { id: 'nasa-jsc-oma-iss058', kind: 'web', publisher: 'NASA JSC Crew Earth Observations', title: 'Hurricane Oma, ISS Expedition 58 time-lapse', url: 'https://eol.jsc.nasa.gov/Videos/CrewEarthObservationsVideos/Special.htm', checkedAt: '2026-12-13' },
  'P60-VID-003': { id: 'noaa-omao-helene-eye', kind: 'web', publisher: 'NOAA Office of Marine and Aviation Operations', title: 'Eye of Hurricane Helene seen from NOAA WP-3D Orion Hurricane Hunter', url: 'https://www.omao.noaa.gov/aircraft-operations/news-media/video/view-eye-helene-seen-noaa-wp-3d-orion-hurricane-hunter-credit-nick-underwood-noaa', checkedAt: '2026-12-13' },
  'P60-VID-005': { id: 'noaa-oer-waves', kind: 'web', publisher: 'NOAA Ocean Exploration', title: 'Wind-driven North Atlantic swells (Ocean fact: waves)', url: 'https://oceanexplorer.noaa.gov/ocean-fact/waves/', checkedAt: '2026-12-13' },
});
const EXTRA_DATA = [
  { id: 'ace-2018', sourceId: 'noaa-2026-wrapup', description: 'Previous record: 2018 (central + eastern Pacific, accumulated cyclone energy)', value: 318, unit: 'ACE' },
  { id: 'gfdl-rain-14', sourceId: 'gfdl-warming', description: 'Rainfall near the storm, 2 °C warming (model mean, range +6 to +22 %)', value: 14, unit: '%' },
  { id: 'gfdl-intensity-10', sourceId: 'gfdl-warming', description: 'Hurricane intensity, 2 °C warming: +1 to +10 % (upper value shown)', value: 10, unit: '%' },
];

const ANIM = {
  none: { type: 'none', fromScale: 1, toScale: 1, easing: 'ease_in_out' },
  push_in: { type: 'push_in', fromScale: 1, toScale: 1.08, easing: 'ease_in_out' },
  pull_out: { type: 'pull_out', fromScale: 1.08, toScale: 1, easing: 'ease_in_out' },
  pan_right: { type: 'pan_right', fromScale: 1.05, toScale: 1.05, easing: 'ease_in_out' },
  pan_left: { type: 'pan_left', fromScale: 1.05, toScale: 1.05, easing: 'ease_in_out' },
  diagram_build: { type: 'diagram_build', fromScale: 1, toScale: 1, easing: 'ease_out' },
};
const CUT_BEFORE_SPEECH = 12; // cut 0.4 s before the next paragraph starts
const AFTER_LAST_SPEECH = 18; // breath shot starts 0.6 s after a chapter's last word

function overlayFrames(o, shotFrames, rel) {
  const words = o.text.split(/\s+/).length;
  let start = o.from ? rel(o.from) : o.start ?? (o.style === 'lower_third' ? 20 : 30);
  let end;
  if (o.to) end = rel(o.to);
  else if (o.frames) end = start + o.frames;
  else if (o.style === 'lower_third') end = start + 150;
  else if (o.style === 'title') end = shotFrames - 12;
  else if (o.style === 'source_credit') end = start + Math.min(300, shotFrames - 60);
  else end = start + Math.min(210, Math.max(90, 30 + 9 * words + 30)); // 050 reading time + 1 s
  end = Math.min(end, shotFrames - 12);
  start = Math.max(0, Math.min(start, end - 30));
  assert.ok(end - start >= 30, `overlay "${o.text}" too short (${end - start} frames)`);
  return { startFrame: start, endFrame: end };
}

export function buildScene063(plan, timing) {
  const v2 = read('docs/pilot/60s-script-v2.scene.json');
  const rights = read('assets/film/rights-manifest-063.json');
  assert.equal(plan.chapters.length, timing.chapters.length, 'plan and narration chapters differ');
  const pStart = new Map(timing.chapters.flatMap((c) => c.paragraphs.map((p) => [p.id, p.startFrame])));
  const used = new Set(['brand-intro', 'brand-outro']);
  const scenes = [{
    id: 'intro', beat: 'intro', title: 'Brand intro',
    shots: [{ id: 'S000', kind: 'brand_intro', duration: { frames: timing.intro }, assetIds: ['brand-intro'], transitionIn: { type: 'cut', frames: 0 } }],
  }];

  timing.chapters.forEach((ch, ci) => {
    const spec = plan.chapters[ci];
    const ids = ch.paragraphs.map((p) => p.id);
    const cutAfter = (pid) => {
      const k = ids.indexOf(pid);
      assert.ok(k >= 0, `chapter ${ci + 1}: ${pid} is not one of its paragraphs`);
      return k + 1 < ids.length ? ch.paragraphs[k + 1].startFrame - CUT_BEFORE_SPEECH : ch.speechEndFrame + AFTER_LAST_SPEECH;
    };
    // Group shots by `until`, split each span by share.
    const shots = [];
    let cursor = ch.startFrame;
    let i = 0;
    while (i < spec.shots.length) {
      const until = spec.shots[i].until;
      const group = [];
      while (i < spec.shots.length && spec.shots[i].until === until) group.push(spec.shots[i++]);
      const end = cutAfter(until);
      const span = end - cursor;
      assert.ok(span > 0, `chapter ${ci + 1}: empty span up to ${until}`);
      const shares = group.map((g) => g.share ?? 1 / group.length);
      assert.ok(Math.abs(shares.reduce((a, b) => a + b, 0) - 1) < 1e-6, `chapter ${ci + 1}: shares up to ${until} must add up to 1`);
      // Split points snap to the nearest sentence pause inside the span (cuts never mid-sentence).
      const pausesInSpan = ch.paragraphs.flatMap((p) => p.sentencePauseFrames ?? []).filter((f) => f > cursor + 60 && f < end - 60);
      let acc = 0;
      const splits = shares.slice(0, -1).map((sh) => {
        acc += sh;
        const target = cursor + Math.round(span * acc);
        if (!pausesInSpan.length) return target;
        return pausesInSpan.reduce((best, f) => (Math.abs(f - target) < Math.abs(best - target) ? f : best));
      });
      [...splits, end].forEach((at, gi) => {
        const frames = at - cursor;
        assert.ok(frames > 30, `chapter ${ci + 1}: split up to ${until} leaves a ${frames}-frame shot`);
        shots.push({ spec: group[gi], start: cursor, frames });
        cursor += frames;
      });
    }
    const last = ci + 1 === timing.chapters.length;
    const breathEnd = last ? timing.outroStartFrame : ch.endFrame;
    shots.push({ spec: { ...spec.breath, kind: 'breathing_video', breath: true }, start: cursor, frames: breathEnd - cursor });

    const sceneStart = ch.startFrame;
    scenes.push({
      id: `chapter-${ci + 1}`, beat: spec.beat, title: ch.title.slice(0, 120),
      shots: shots.map(({ spec: s, start, frames }, si) => {
        const rel = (pid) => {
          assert.ok(pStart.has(pid), 'unknown paragraph ' + pid);
          return pStart.get(pid) - start;
        };
        const transitionIn = si === 0
          ? (ci === 0 ? { type: 'crossfade', frames: 9 } : { type: 'dip_to_black', frames: 18 })
          : s.breath ? { type: 'crossfade', frames: 24 } : { type: 'crossfade', frames: 12 };
        const shot = {
          id: s.breath ? `C${ci + 1}B` : `C${ci + 1}S${String(si + 1).padStart(2, '0')}`,
          kind: s.kind, duration: { frames }, assetIds: s.asset ? [s.asset] : [], transitionIn,
          animation: s.kind === 'infographic' ? ANIM.diagram_build : ANIM[s.anim ?? 'none'],
          overlays: (s.overlays ?? []).map((o) => ({
            style: o.style, text: o.text, ...overlayFrames(o, frames, rel),
            sourceIds: o.sources ?? [], dataRefIds: [],
          })),
        };
        if (s.kind === 'infographic') {
          assert.ok(s.dataRefs?.length, 'infographic needs dataRefs');
          shot.overlays[0].dataRefIds = s.dataRefs;
        }
        if (s.asset) {
          used.add(s.asset);
          let from = Math.max(s.in ?? 0, USABLE_FROM[s.asset] ?? 0);
          if (plan.minIn !== undefined && !EARLY_OK.has(s.asset) && !s.asset.startsWith('brand-')) {
            assert.ok((s.in ?? 0) >= plan.minIn, `${s.asset}: in-point ${s.in ?? 0} s is before the ${plan.minIn} s minimum (skip clip openings)`);
            from = Math.max(from, plan.minIn);
          }
          shot.assetInFrame = Math.round(from * 30);
        }
        return shot;
      }),
      narration: ch.paragraphs.map((p) => ({ id: p.id, text: p.text, startFrame: p.startFrame - sceneStart, endFrame: p.endFrame - sceneStart })),
    });
  });
  scenes.push({
    id: 'outro', beat: 'outro', title: 'Brand outro',
    shots: [{ id: 'S999', kind: 'brand_outro', duration: { frames: timing.durationFrames - timing.outroStartFrame }, assetIds: ['brand-outro'], transitionIn: { type: 'crossfade', frames: 9 } }],
  });

  // Every named variant (v2, v2g, 052 planner output) uses the reworked V2 sources; V1 has none.
  const rework = Boolean(plan.variant);
  const v2Assets = new Map(v2.assets.map((a) => [a.id, a]));
  const assets = [...used].sort().map((id) => {
    if (v2Assets.has(id)) {
      const asset = v2Assets.get(id);
      return rework && P60_SOURCES[id] && !asset.sourceIds?.length ? { ...asset, sourceIds: [P60_SOURCES[id].id] } : asset;
    }
    const r = rights.assets.find((a) => a.asset_id === id);
    assert.ok(r, 'unknown asset ' + id);
    const n = id.split('-')[2].replace('SVS', '');
    return {
      id, kind: id.includes('ELNINO') || id.includes('SEALEVEL') ? 'map' : 'footage', rightsStatus: 'unreviewed',
      ...(r.pin_policy ? {} : { sha256: r.technical.sha256 }), credit: r.credits.slice(0, 200), sourceIds: [`nasa-svs-${n}`],
    };
  });
  const titles = {
    v2: 'Hurricanes: Powered by the Ocean (reworked film V2, private test)',
    v2g: 'Hurricanes: Powered by the Ocean (film V2, Gemini voice, private test)',
  };
  return {
    schemaVersion: 1, id: rework ? `hurricanes-9min-${plan.variant}` : 'hurricanes-9min-v1',
    title: titles[plan.variant] ?? (rework ? `Hurricanes: Powered by the Ocean (${plan.variant}, private test)` : 'Hurricanes: Powered by the Ocean (9-minute film, private test)'),
    language: 'en', fps: 30, width: 1920, height: 1080, durationFrames: timing.durationFrames,
    sources: [...v2.sources, ...EXTRA_SOURCES, ...(rework ? [...V2_SOURCES, ...Object.values(P60_SOURCES).filter((x) => assets.some((a) => a.sourceIds?.includes(x.id)))] : [])], assets, dataRefs: [...v2.dataRefs, ...EXTRA_DATA], scenes,
    publicationAuthorized: false,
  };
}

/** 063 V2 rule (review 1): no source segment is shown twice. Returns overlapping pairs. */
export async function segmentOverlaps(doc) {
  const { timeline } = await import('./scene-render-v1-plan.mjs');
  const spans = timeline(doc).filter((s) => s.assetIds.length && !s.kind.startsWith('brand_'))
    .map((s) => ({ id: s.id, asset: s.assetIds[0], a: s.assetInFrame ?? 0, b: (s.assetInFrame ?? 0) + s.renderFrames }));
  const out = [];
  spans.forEach((x, i) => spans.slice(i + 1).forEach((y) => {
    if (x.asset === y.asset && x.a < y.b && y.a < x.b) out.push(`${x.id}/${y.id} ${x.asset}`);
  }));
  return out;
}

/**
 * Every shot fits its private source: in-point + duration + outgoing blend, and
 * (with `tailGuard`) never reaches into the last `tailGuard` seconds of a foreign clip.
 */
export async function sourceFit(doc, tailGuard = 0) {
  const { timeline } = await import('./scene-render-v1-plan.mjs');
  return timeline(doc).filter((s) => s.assetIds.length).map((s) => {
    const id = s.assetIds[0];
    const needs = s.kind === 'brand_intro' ? s.frames : (s.assetInFrame ?? 0) + s.renderFrames;
    const have = SOURCE_SECONDS[id] - (id.startsWith('brand-') ? 0 : tailGuard);
    return { id: s.id, asset: id, needSeconds: needs / 30, haveSeconds: have, ok: needs / 30 <= have + 1e-3 };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.ok([4, 5].includes(process.argv.length), 'usage: build-scene-063.mjs TIMING.json OUT.scene.json [SHOTS.json]');
    const timing = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    const shotsFile = process.argv[4] ? resolve(process.argv[4]) : `${repo}docs/film/hurricanes-9min-shots.json`;
    const plan = JSON.parse(readFileSync(shotsFile, 'utf8'));
    const doc = buildScene063(plan, timing);
    const { validateSceneDocument } = await import('../packages/core/dist/scene-schema/v1.js');
    const v = validateSceneDocument(doc);
    assert.ok(v.ok, v.ok ? '' : v.errors.slice(0, 8).join('\n'));
    const bad = (await sourceFit(doc, plan.tailGuard ?? 0)).filter((f) => !f.ok);
    assert.equal(bad.length, 0, `sources too short${plan.tailGuard ? ` (last ${plan.tailGuard} s of each clip excluded)` : ''}: ` + bad.map((b) => `${b.id} ${b.asset} needs ${b.needSeconds.toFixed(2)} s of ${b.haveSeconds}`).join('; '));
    if (doc.id.startsWith('hurricanes-9min-v2')) {
      const overlaps = await segmentOverlaps(doc);
      assert.equal(overlaps.length, 0, 'source segments used twice: ' + overlaps.join('; '));
    }
    writeFileSync(process.argv[3], JSON.stringify(doc, null, 2) + '\n');
    const shots = doc.scenes.reduce((a, s) => a + s.shots.length, 0);
    console.log(`063 SCENE PASS: ${doc.durationFrames} frames (${(doc.durationFrames / 1800).toFixed(2)} min), ${doc.scenes.length} scenes, ${shots} shots`);
  } catch (error) {
    console.error('063 SCENE NO-GO: ' + String(error?.message ?? error).slice(0, 1200));
    process.exitCode = 1;
  }
}
