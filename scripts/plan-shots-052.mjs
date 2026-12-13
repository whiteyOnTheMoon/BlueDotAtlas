#!/usr/bin/env node
// Roadmap 052: plan the shots of a film from its narration timing and a media catalog.
// Usage: node scripts/plan-shots-052.mjs <narration-timing.json> <catalog.json> <out-shots.json> [--storyboard <063-shots.json>]
// Writes a 063 shot plan (every shot with its reason) and prints the rhythm report.
// Exit 1 when the rhythm report has blockers (B-roll loop or reused segment).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  planShots,
  flatShots,
  rhythmReport,
  toShotPlan063,
} from '../packages/video/scene-director/shot-planner.mjs';
import { SOURCE_SECONDS } from './build-scene-063.mjs';

/** Storyboard hints from a hand-made 063 shot plan: chapter beats and infographic paragraphs. */
export function storyboardFrom063(plan) {
  const paragraphs = {};
  for (const c of plan.chapters) {
    for (const s of c.shots)
      if (s.kind === 'infographic')
        paragraphs[s.until] = { visual: 'infographic', dataRefs: s.dataRefs, overlays: s.overlays };
  }
  return { beats: plan.chapters.map((c) => c.beat), paragraphs };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--storyboard');
  const storyboardPath = i >= 0 ? args.splice(i, 2)[1] : undefined;
  if (args.length !== 3) {
    console.error(
      'usage: plan-shots-052.mjs <narration-timing.json> <catalog.json> <out-shots.json> [--storyboard <063-shots.json>]',
    );
    process.exit(2);
  }
  const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const timing = read(args[0]);
  const catalog = read(args[1]);
  catalog.items = catalog.items.map((x) => ({ ...x, seconds: x.seconds ?? SOURCE_SECONDS[x.id] }));
  const plan = planShots(timing, catalog, {
    storyboard: storyboardPath ? storyboardFrom063(read(storyboardPath)) : undefined,
  });
  const report = rhythmReport(flatShots(plan), plan.rules);
  writeFileSync(args[2], JSON.stringify(toShotPlan063(plan), null, 2) + '\n');
  for (const x of report.findings)
    console.log(`${x.severity === 'blocker' ? 'BLOCKER' : 'warning'} ${x.code}: ${x.message}`);
  console.log(JSON.stringify(report.metrics));
  console.log(
    `052 SHOT PLAN ${report.ok ? 'PASS' : 'FAIL'}: ${report.metrics.shots} shots, ${report.metrics.distinctClips} clips → ${args[2]}`,
  );
  process.exit(report.ok ? 0 : 1);
}
