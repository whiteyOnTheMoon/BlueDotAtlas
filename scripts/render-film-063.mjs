#!/usr/bin/env node
// Roadmap 063: private render of the ~9-minute hurricane film (Scene-Director V1,
// streaming + resume). Runs INSIDE the offline pilot046ffmpeg container:
//   /source  read-only private stage (.private-046/stage)
//   /voice   read-only narration (.private-046/film-063-tts-01)
//   /review  private output (.private-046/film-063-01, 0700); rerun resumes
// Modes: --preflight (no writes) | --render (BDA_FILM_063_PRIVATE=TRUE)
// Never publishes; media stay PRIVATE_INTERNAL_TEST_ONLY.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildScene063 } from './build-scene-063.mjs';
import { V2_STAGE_FILES, probeSeconds, regularFile, shaFile, sourceNeeds } from './render-pilot-v2.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
/** Production variants (DEC-068 v1; DEC-070/071 v2 with grade + own music). */
export const VARIANTS_063 = Object.freeze({
  v1: { scene: 'docs/film/hurricanes-9min.scene.json', timing: 'docs/film/hurricanes-9min.narration-timing.json', shots: 'docs/film/hurricanes-9min-shots.json', grade: false, music: false },
  v2: { scene: 'docs/film/hurricanes-9min-v2.scene.json', timing: 'docs/film/hurricanes-9min-v2.narration-timing.json', shots: 'docs/film/hurricanes-9min-v2-shots.json', grade: true, music: true },
  // Gemini voice: its timing/scene are committed once the measured Gemini narration exists (lengths differ from Kokoro).
  v2g: { scene: 'docs/film/hurricanes-9min-v2g.scene.json', timing: 'docs/film/hurricanes-9min-v2g.narration-timing.json', shots: 'docs/film/hurricanes-9min-v2g-shots.json', grade: true, music: true },
});
export function variant063(name = process.env.BDA_FILM_063_VARIANT ?? 'v1') {
  assert.ok(VARIANTS_063[name], 'unknown variant ' + name);
  return { name, ...VARIANTS_063[name] };
}
export const SCENE_063 = join(repo, VARIANTS_063.v1.scene);
export const TIMING_063 = join(repo, VARIANTS_063.v1.timing);

/** Stage-relative file for every asset of the film (V2 layout + approved 063 clips). */
export function stageFile063(id) {
  if (V2_STAGE_FILES[id]) return V2_STAGE_FILES[id];
  assert.match(id, /^F063-K\d{1,2}-[A-Z0-9-]+$/, 'unknown asset ' + id);
  return `film/.private-063/${id}.mp4`;
}

/** The narration measured on this machine must give exactly the committed timeline. */
export function checkTiming(measured, committed) {
  assert.equal(measured.scope, '063_PRIVATE_NARRATION');
  assert.equal(measured.published, false);
  assert.equal(measured.scriptSha256, committed.scriptSha256, 'narration made from a different script');
  assert.equal(measured.durationFrames, committed.durationFrames, 'narration length differs from the committed timeline');
  const frames = (t) => t.chapters.flatMap((c) => c.paragraphs.map((p) => `${p.id}:${p.startFrame}-${p.endFrame}`)).join(',');
  assert.equal(frames(measured), frames(committed), 'paragraph frames differ from the committed timeline');
  return true;
}

export function preflight({ stageRoot, voiceDir, requireNarration = true, variant = variant063() }) {
  const doc = readJson(join(repo, variant.scene));
  const committed = readJson(join(repo, variant.timing));
  assert.equal(doc.publicationAuthorized, false);
  // The committed scene must be exactly what the builder makes from the committed timing.
  assert.deepEqual(buildScene063(readJson(join(repo, variant.shots)), committed), doc,
    'committed scene document is not reproducible from shots + timing');
  const v2 = readJson(join(repo, 'assets/pilot/rights-manifest-v2.json'));
  const f063 = readJson(join(repo, 'assets/film/rights-manifest-063.json'));
  const pinsFile = join(stageRoot, 'film/.private-063/daily-pins.json');
  const dailyPins = existsSync(pinsFile) ? readJson(pinsFile) : {};
  const needs = sourceNeeds(doc);
  const assets = {};
  for (const id of Object.keys(needs)) {
    const file = join(stageRoot, stageFile063(id));
    const st = regularFile(file);
    const pinned = v2.assets.find((a) => a.asset_id === id)?.technical
      ?? (() => { const a = f063.assets.find((x) => x.asset_id === id); return a && (a.pin_policy ? dailyPins[id] : a.technical); })();
    if (id.startsWith('V2-') || id.startsWith('F063-')) {
      assert.ok(pinned, id + ' has no pinned size/SHA');
      assert.equal(st.size, pinned.bytes, id + ' size mismatch');
      assert.equal(shaFile(file), pinned.sha256, id + ' SHA-256 mismatch');
    }
    const have = probeSeconds(file);
    assert.ok(have + 1e-3 >= needs[id], `${id}: source has ${have.toFixed(2)} s, film needs ${needs[id].toFixed(2)} s`);
    assets[id] = { file };
    console.log(`063 FILM ASSET OK: ${id} ${have.toFixed(2)} s >= ${needs[id].toFixed(2)} s${pinned ? ' + SHA' : ''}`);
  }
  const wav = join(voiceDir, 'film-063-narration.wav');
  if (!requireNarration && !existsSync(wav)) {
    console.log('063 FILM NARRATION: not generated yet (run --tts after approval)');
    return { doc, assets, narration: null, music: null };
  }
  const report = readJson(join(voiceDir, 'film-063-narration-timing.json'));
  checkTiming(report, committed);
  assert.equal(regularFile(wav).size, doc.durationFrames * 1600 * 4 + 44, 'narration WAV length');
  assert.equal(shaFile(wav), report.wavSha256, 'narration WAV SHA mismatch');
  let music = null;
  if (variant.music) {
    music = join(voiceDir, 'film-063-music.wav');
    assert.equal(regularFile(music).size, doc.durationFrames * 1600 * 4 + 44, 'music bed length');
    assert.equal(shaFile(music), report.music?.sha256, 'music bed SHA mismatch');
  }
  console.log(`063 FILM NARRATION OK: ${report.words} words, ${report.meanWordsPerSecond} words/s, timeline identical to the committed one` +
    (report.wavSha256 === committed.wavSha256 ? ' (bit-identical audio)' : ''));
  return { doc, assets, narration: wav, music };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  try {
    assert.ok(process.argv.length === 3 && ['--preflight', '--render'].includes(mode), 'use --preflight or --render');
    const stageRoot = process.env.BDA_FILM_063_STAGE_ROOT ?? '/source';
    const voiceDir = process.env.BDA_FILM_063_VOICE_ROOT ?? '/voice';
    const out = process.env.BDA_FILM_063_OUTPUT_ROOT ?? '/review';
    const variant = variant063();
    console.log(`063 FILM VARIANT: ${variant.name} (grade ${variant.grade}, music ${variant.music})`);
    const { doc, assets, narration, music } = preflight({ stageRoot, voiceDir, requireNarration: mode === '--render', variant });
    if (mode === '--preflight') {
      console.log('063 FILM PREFLIGHT PASS: no rendering, no writes');
    } else {
      assert.equal(process.env.BDA_FILM_063_PRIVATE, 'TRUE', 'explicit BDA_FILM_063_PRIVATE=TRUE required');
      const st = statSync(out);
      assert.ok(st.isDirectory() && (st.mode & 0o077) === 0, 'output must be a private 0700 directory');
      const { renderScene } = await import('./render-scene-v1.mjs');
      const { runWithRecovery } = await import('./render-recovery-062.mjs');
      // 060: the immutable render manifest is written before rendering; a rerun with the same
      // inputs finds the identical manifest, changed inputs are refused.
      const { manifestFor } = await import('./render-manifest-060.mjs');
      const { writeRenderManifest } = await import('../packages/video/render-manifest/v1.mjs');
      const { manifest, text } = await manifestFor(doc, JSON.parse(readFileSync(join(repo, variant.timing), 'utf8')), { grade: variant.grade, music: variant.music });
      console.log(`063 FILM RENDER MANIFEST ${writeRenderManifest(join(out, 'render-manifest.v1.json'), text)}: ${manifest.manifestSha256}`);
      const started = Date.now();
      // 062: transient failures (timeout, disk full, stop) are retried with the verified parts kept;
      // missing sources, QA failures and changed inputs stop at once. No film is written on failure.
      const recovery = await runWithRecovery(() => renderScene({
        doc, assets, narration, introAudio: assets['brand-intro'].file, out, music, grade: variant.grade,
        onProgress: (k, n) => { if (k % 5 === 0 || k === n) console.log(`063 FILM PROGRESS ${k}/${n} parts after ${Math.round((Date.now() - started) / 60000)} min`); },
      }), {
        work: join(out, '.work-scene-v1'),
        maxAttempts: 2,
        onFailure: (f) => console.error(`063 FILM ATTEMPT ${f.attempt} FAILED (${f.code})${f.retry ? ', retrying with the verified parts' : ''}: ${f.message.slice(0, 300)}`),
        wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      });
      if (!recovery.ok) throw new Error(`render failed (${recovery.code}) after ${recovery.attempts} attempt(s); finished parts kept in ${join(out, '.work-scene-v1')}`);
      console.log('063 FILM PRIVATE PASS: ' + join(out, 'scene-v1.mp4') + ' (not published; owner review required)');
    }
  } catch (error) {
    console.error('063 FILM NO-GO: ' + String(error?.message ?? error).slice(0, 800));
    process.exitCode = 1;
  }
}
