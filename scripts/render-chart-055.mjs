#!/usr/bin/env node
// Roadmap 055: renders the four hurricane charts (stills and/or 1080p30 clips).
// Usage: node scripts/render-chart-055.mjs <outDir> [--stills] [--clips] [--seconds 8]
// Output stays where it is written (scratch/private); it is never committed.
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { chartFrame, chartTimings, FPS } from '../packages/video/charts/charts.mjs';
import { hurricaneCharts } from '../packages/video/charts/specs-055.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
export const loadCharts = () =>
  hurricaneCharts(
    read('docs/film/hurricanes-9min-v2g.scene.json'),
    read('docs/data/noaa-cpc-oni-2015-2026.json'),
  );

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${r.stderr}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const out = args[0];
  if (!out || out.startsWith('--')) {
    console.error('usage: render-chart-055.mjs <outDir> [--stills] [--clips] [--seconds 8]');
    process.exit(2);
  }
  const si = args.indexOf('--seconds');
  const frames = Math.round((si >= 0 ? Number(args[si + 1]) : 8) * FPS);
  const clips = args.includes('--clips');
  const stills = args.includes('--stills') || !clips;
  mkdirSync(out, { recursive: true });
  for (const [name, spec] of Object.entries(loadCharts())) {
    const t = chartTimings(frames);
    if (stills)
      for (const [tag, f] of [
        ['start', 0],
        ['mid', Math.round(t.build / 2)],
        ['end', frames - 1],
      ]) {
        const svg = join(out, `${name}-${tag}.svg`);
        writeFileSync(svg, chartFrame(spec, f, frames));
        run('rsvg-convert', ['-o', join(out, `${name}-${tag}.png`), svg]);
        rmSync(svg);
      }
    if (clips) {
      const dir = join(out, `${name}-frames`);
      mkdirSync(dir, { recursive: true });
      for (let f = 0; f < frames; f++) {
        const svg = join(dir, 'f.svg');
        writeFileSync(svg, chartFrame(spec, f, frames));
        run('rsvg-convert', ['-o', join(dir, `${String(f).padStart(5, '0')}.png`), svg]);
      }
      run('ffmpeg', [
        '-y',
        '-v',
        'error',
        '-framerate',
        String(FPS),
        '-i',
        join(dir, '%05d.png'),
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(FPS),
        join(out, `${name}.mp4`),
      ]);
      rmSync(dir, { recursive: true });
    }
    console.log(`${name}: ${stills ? 'stills ' : ''}${clips ? 'clip' : ''}`);
  }
}
