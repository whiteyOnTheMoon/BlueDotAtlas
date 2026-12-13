#!/usr/bin/env node
// Roadmap 060: render manifest V1 and timeline preview for a scene document.
// Usage: node scripts/render-manifest-060.mjs <scene.json> <narration-timing.json> <out-dir> [--grade] [--music]
// Writes <out-dir>/render-manifest.v1.json (immutable: same content again is fine, different content is refused)
// and <out-dir>/timeline-preview.svg. Needs the core build for the scene contract.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildRenderManifest,
  timelinePreviewSvg,
  writeRenderManifest,
} from '../packages/video/render-manifest/v1.mjs';
import { timeline } from './scene-render-v1-plan.mjs';

/** Delivery profile of the scene renderer (render-scene-v1.mjs). */
export const DELIVERY_V1 = Object.freeze({
  width: 1920,
  height: 1080,
  fps: 30,
  video: 'h264 crf20 veryfast bf0 yuv420p bt709',
  audio: 'aac 192k 48kHz stereo',
});

/** Manifest for a scene document and its narration timing (audio identities from the timing file). */
export async function manifestFor(doc, timing, { grade = false, music = false } = {}) {
  const { validateSceneDocument } = await import('../packages/core/dist/scene-schema/v1.js');
  const { RENDERER_VERSION, GRADE } = await import('./render-scene-v1.mjs');
  const valid = validateSceneDocument(doc);
  if (!valid.ok) throw new Error('scene document invalid: ' + valid.errors.slice(0, 3).join('; '));
  return buildRenderManifest({
    doc: valid.document,
    timeline,
    renderer: { name: 'scene-v1', version: RENDERER_VERSION },
    delivery: DELIVERY_V1,
    grade: grade ? GRADE : null,
    audio: {
      narration: {
        sha256: timing.wavSha256,
        scriptSha256: timing.scriptSha256,
        provider: timing.provider,
        model: timing.model ?? null,
        voice: timing.voice,
        speechSeconds: timing.speechSeconds,
      },
      music:
        music && timing.music
          ? {
              sha256: timing.music.sha256,
              generator: timing.music.generator,
              mood: timing.music.mood,
            }
          : null,
      introSound: 'brand-intro',
    },
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const grade = args.includes('--grade');
  const music = args.includes('--music');
  const files = args.filter((a) => !a.startsWith('--'));
  try {
    if (files.length !== 3)
      throw new Error(
        'usage: render-manifest-060.mjs <scene.json> <narration-timing.json> <out-dir> [--grade] [--music]',
      );
    const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
    const { manifest, text } = await manifestFor(read(files[0]), read(files[1]), { grade, music });
    const state = writeRenderManifest(join(files[2], 'render-manifest.v1.json'), text);
    writeFileSync(join(files[2], 'timeline-preview.svg'), timelinePreviewSvg(manifest));
    console.log(
      `060 RENDER MANIFEST ${state.toUpperCase()}: ${manifest.order.length} shots, ${manifest.media.length} media, ${manifest.sources.length} sources, sha256 ${manifest.manifestSha256}`,
    );
  } catch (error) {
    console.error('060 RENDER MANIFEST NO-GO: ' + String(error?.message ?? error).slice(0, 600));
    process.exitCode = 1;
  }
}
