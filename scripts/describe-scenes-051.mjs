#!/usr/bin/env node
// Roadmap 051: main and substitute visualisation for every chapter scene of a film.
// Usage: node scripts/describe-scenes-051.mjs <narration-timing.json> <scene.json> [--json]
// Exit 1 when a scene has no checked main or substitute visualisation.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeVisuals } from '../packages/video/scene-director/scene-taxonomy.mjs';
import { loadMedia, needsFromTiming } from './select-assets-054.mjs';

/** One need per chapter: its most frequent paragraph motifs and the data references of its graphics. */
export function chapterNeeds(timing, scene, catalog) {
  const paragraphNeeds = needsFromTiming(timing, catalog);
  return timing.chapters.map((ch, ci) => {
    const freq = {};
    for (const n of paragraphNeeds.filter((x) => ch.paragraphs.some((p) => p.id === x.id)))
      for (const m of n.motifs) freq[m] = (freq[m] ?? 0) + 1;
    const top = Math.max(0, ...Object.values(freq));
    const sceneDoc = scene.scenes.find((s) => s.id === `chapter-${ci + 1}`);
    const dataRefs = [
      ...new Set(
        (sceneDoc?.shots ?? []).flatMap((s) =>
          (s.overlays ?? []).flatMap((o) => o.dataRefIds ?? []),
        ),
      ),
    ];
    return {
      id: `chapter-${ci + 1}`,
      title: ch.title,
      motifs: Object.keys(freq).filter((m) => freq[m] === top),
      seconds: 6,
      dataRefs,
    };
  });
}

export function describeFilm(timing, scene) {
  const { catalog, candidates, approvals } = loadMedia();
  return chapterNeeds(timing, scene, catalog).map((need) =>
    describeVisuals(need, candidates, catalog, { approvals }),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const files = args.filter((a) => a !== '--json');
  if (files.length !== 2) {
    console.error('usage: describe-scenes-051.mjs <narration-timing.json> <scene.json> [--json]');
    process.exit(2);
  }
  const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const results = describeFilm(read(files[0]), read(files[1]));
  const label = (v) =>
    `${v.type}${v.assetId ? ' ' + v.assetId : v.dataRefs ? ' ' + v.dataRefs.join(',') : ''}${v.checked ? '' : ' (NOT CHECKED: ' + v.why + ')'}`;
  if (json) console.log(JSON.stringify(results, null, 2));
  else
    for (const r of results)
      console.log(
        `${r.ok ? 'ok  ' : 'OPEN'} ${r.needId}: main ${label(r.main)} | substitute ${label(r.fallback)}`,
      );
  const open = results.filter((r) => !r.ok).length;
  console.log(
    `051 SCENE VISUALS ${open ? 'OPEN' : 'PASS'}: ${results.length - open}/${results.length} scenes with checked main and substitute`,
  );
  process.exit(open ? 1 : 0);
}
