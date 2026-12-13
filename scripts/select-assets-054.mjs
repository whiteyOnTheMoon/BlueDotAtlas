#!/usr/bin/env node
// Roadmap 054: rank and select media for every paragraph of a film, with reasons.
// Usage: node scripts/select-assets-054.mjs <narration-timing.json> <out-selection.json> [--purpose publication] [--seconds 6]
// Reads the rights manifests, the 052 media catalog and the owner approvals (054).
// Writes the selection log: per paragraph the decision, the reasons and the top 3 of the ranking.
// Exit 0 always for private tests (open approvals are listed); with --purpose publication exit 1 when anything is open.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  candidatesFromManifests,
  selectAll,
} from '../packages/video/scene-director/asset-ranker.mjs';
import { motifsOf } from '../packages/video/scene-director/shot-planner.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => JSON.parse(readFileSync(resolve(repo, p), 'utf8'));

export const MANIFESTS = [
  'assets/pilot/rights-manifest.json',
  'assets/pilot/rights-manifest-v2.json',
  'assets/film/rights-manifest-063.json',
];
export const CATALOG = 'docs/film/hurricanes-media-catalog-052.json';
export const APPROVALS = 'docs/film/asset-approvals-054.json';

/** The film's media inputs: candidates from the manifests and catalog, and the owner approvals. */
export function loadMedia() {
  const catalog = read(CATALOG);
  return {
    catalog,
    candidates: candidatesFromManifests(MANIFESTS.map(read), catalog),
    approvals: read(APPROVALS).approvals,
  };
}

/** One need per paragraph: motifs and place from the text, period from years in it. */
export function needsFromTiming(timing, catalog, seconds = 6) {
  return timing.chapters
    .flatMap((c) => c.paragraphs)
    .map((p) => {
      const years = [...p.text.matchAll(/\b(19|20)\d\d\b/g)].map((m) => Number(m[0]));
      return {
        id: p.id,
        motifs: motifsOf(p.text, catalog.motifKeywords),
        place: motifsOf(p.text, catalog.placeKeywords ?? {}),
        ...(years.length ? { period: { from: Math.min(...years), to: Math.max(...years) } } : {}),
        seconds,
      };
    });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(name);
    return i < 0 ? fallback : args.splice(i, 2)[1];
  };
  const purpose = opt('--purpose', 'private_test');
  const seconds = Number(opt('--seconds', '6'));
  if (args.length !== 2 || !['private_test', 'publication'].includes(purpose)) {
    console.error(
      'usage: select-assets-054.mjs <narration-timing.json> <out-selection.json> [--purpose publication] [--seconds 6]',
    );
    process.exit(2);
  }
  const { catalog, candidates, approvals } = loadMedia();
  const timing = JSON.parse(readFileSync(args[0], 'utf8'));
  const results = selectAll(needsFromTiming(timing, catalog, seconds), candidates, {
    purpose,
    approvals,
  });
  const log = {
    schemaVersion: 1,
    roadmap: '054',
    purpose,
    inputs: { timing: args[0], catalog: CATALOG, manifests: MANIFESTS, approvals: APPROVALS },
    selections: results.map(({ ranking, ...r }) => ({
      ...r,
      top: ranking
        .slice(0, 3)
        .map(({ assetId, score, eligible, gates }) => ({
          assetId,
          score,
          eligible,
          openGates: gates.filter((g) => !g.approvedBy).map((g) => g.gate),
        })),
    })),
  };
  writeFileSync(args[1], JSON.stringify(log, null, 2) + '\n');
  const count = (s) => results.filter((r) => r.status === s).length;
  for (const r of results.filter((x) => x.status !== 'selected'))
    console.log(
      `${r.status} ${r.needId}: ${r.proposal ? `proposal ${r.proposal}, open ${r.openGates.map((g) => g.gate).join('+')}` : r.why}`,
    );
  console.log(
    `054 ASSET SELECTION (${purpose}): ${count('selected')} selected, ${count('needs_approval')} need approval, ${count('no_candidate')} without candidate → ${args[1]}`,
  );
  process.exit(purpose === 'publication' && count('selected') < results.length ? 1 : 0);
}
