#!/usr/bin/env node
// Roadmap 058: safe-area, contrast, overlap and readability check for all overlays.
// Usage: node scripts/check-text-graphics-058.mjs <scene.json> [--protected <regions.json>] [--json]
// Exit code 1 when a blocker is found.
import { readFileSync } from 'node:fs';
import { validateSceneDocument } from '../packages/core/dist/scene-schema/v1.js';
import { checkTextGraphics, formatTextReport } from '../packages/video/graphics/text-graphics.mjs';

const args = process.argv.slice(2);
const file = args[0];
if (!file || file.startsWith('--')) {
  console.error(
    'usage: check-text-graphics-058.mjs <scene.json> [--protected <regions.json>] [--json]',
  );
  process.exit(2);
}
const res = validateSceneDocument(JSON.parse(readFileSync(file, 'utf8')));
if (!res.ok) {
  console.error('invalid scene document');
  process.exit(2);
}
const pi = args.indexOf('--protected');
const protectedRegions = pi >= 0 ? JSON.parse(readFileSync(args[pi + 1], 'utf8')).regions : {};
const findings = checkTextGraphics(res.document, { protectedRegions });
console.log(
  args.includes('--json') ? JSON.stringify(findings, null, 2) : formatTextReport(findings),
);
process.exit(findings.some((f) => f.severity === 'blocker') ? 1 : 0);
