#!/usr/bin/env node
// Roadmap 059: lint a Scene document V1 before rendering or publishing.
// Usage: node scripts/scene-lint-059.mjs <scene.json> [--timing <narration-timing.json>] [--purpose publication] [--json]
// Exit 0 = no blockers (warnings go to review), 1 = blockers, 2 = usage error.
// Needs the core build (pnpm --filter @bluedotatlas/core build) for the 049 contract check.
import { readFileSync } from 'node:fs';
import {
  lintScene,
  formatLintReport,
  sentencePausesFromTiming,
} from '../packages/video/qa/scene-lint.mjs';
import { SOURCE_SECONDS } from './build-scene-063.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const json = args.includes('--json');
if (json) args.splice(args.indexOf('--json'), 1);
const timingPath = flag('--timing');
const purpose = flag('--purpose') ?? 'private_test';
if (args.length !== 1 || !['private_test', 'publication'].includes(purpose)) {
  console.error(
    'usage: scene-lint-059.mjs <scene.json> [--timing <timing.json>] [--purpose private_test|publication] [--json]',
  );
  process.exit(2);
}
const { validateSceneDocument } = await import('../packages/core/dist/scene-schema/v1.js');
const doc = JSON.parse(readFileSync(args[0], 'utf8'));
const sentencePauses = timingPath
  ? sentencePausesFromTiming(JSON.parse(readFileSync(timingPath, 'utf8')))
  : [];
const result = lintScene(doc, {
  purpose,
  validate: validateSceneDocument,
  assetSeconds: SOURCE_SECONDS,
  sentencePauses,
});
console.log(json ? JSON.stringify(result, null, 2) : formatLintReport(result));
process.exit(result.ok ? 0 : 1);
