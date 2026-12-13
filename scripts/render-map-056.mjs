#!/usr/bin/env node
// Roadmap 056: renders the Baja California map shot (stills and/or a 1080p30 clip).
// Usage: node scripts/render-map-056.mjs <outDir> [--stills] [--clip] [--seconds 8]
// Output stays where it is written (scratch/private); it is never committed.
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mapFrame, FPS } from '../packages/video/maps/maps.mjs';
import { bajaLandfallSpec } from '../packages/video/maps/specs-056.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
export const loadGeo = () => read('docs/data/natural-earth-eastern-pacific-056.json');
export const loadMapSpec = (frames) =>
  bajaLandfallSpec(read('docs/film/hurricanes-9min-v2g.scene.json'), frames);

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${r.stderr}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const out = args[0];
  if (!out || out.startsWith('--')) {
    console.error('usage: render-map-056.mjs <outDir> [--stills] [--clip] [--seconds 8]');
    process.exit(2);
  }
  const si = args.indexOf('--seconds');
  const frames = Math.round((si >= 0 ? Number(args[si + 1]) : 8) * FPS);
  const clip = args.includes('--clip');
  const geo = loadGeo();
  const spec = loadMapSpec(frames);
  mkdirSync(out, { recursive: true });
  const png = (f, file) => {
    const svg = `${file}.svg`;
    writeFileSync(svg, mapFrame(spec, geo, f, frames));
    run('rsvg-convert', ['-o', file, svg]);
    rmSync(svg);
  };
  if (args.includes('--stills') || !clip)
    for (const [tag, f] of [
      ['start', 0],
      ['mid', Math.round(frames * 0.45)],
      ['end', frames - 1],
    ])
      png(f, join(out, `map-${tag}.png`));
  if (clip) {
    const dir = join(out, 'map-frames');
    mkdirSync(dir, { recursive: true });
    for (let f = 0; f < frames; f++) png(f, join(dir, `${String(f).padStart(5, '0')}.png`));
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
      join(out, 'map.mp4'),
    ]);
    rmSync(dir, { recursive: true });
  }
  console.log(`map: ${frames} frames`);
}
