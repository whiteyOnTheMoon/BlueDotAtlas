#!/usr/bin/env node
// DEC-079: restore the private media of the hurricane film on a NEW server.
// Runs INSIDE the film image (scripts/restore-film-063.sh), with the project's
// .private-046 mounted at /work/.private-046. Downloads ONLY the exact official
// URLs of the rights manifests, verifies size + SHA-256 (pinned), resumable
// (.part -> verify -> rename), never overwrites or deletes a verified file,
// never publishes. Brand clips are copied by the shell runner (they live in Git).
//   --check    plan only (no network, no writes)
//   --restore  base sources (046 pilot + V2) and the approved 063 clips
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { V2_STAGE_FILES } from './render-pilot-v2.mjs';
import { downloadTo, fileSha, privateDirectory, stageApproved } from './stage-film-063.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => JSON.parse(readFileSync(join(repo, p), 'utf8'));
export const BASE_HOSTS = Object.freeze(['eol.jsc.nasa.gov', 'www.omao.noaa.gov', 'oceanexplorer.noaa.gov', 'svs.gsfc.nasa.gov']);
/** Sources the v2g film needs besides the 063 clips (CIRA is no longer used, DEC-075). */
export const BASE_IDS = Object.freeze(['P60-VID-001', 'P60-VID-003', 'P60-VID-005', 'V2-VID-SVS5683-ELNINO-SSTA', 'V2-VID-SVS5681-POLO-GPM']);
const MAX_BYTES = 400 * 1024 * 1024;

/** Stage-relative target, URL and pinned size/SHA for every base source. Pure. */
export function basePlan(pilot = read('assets/pilot/rights-manifest.json'), v2 = read('assets/pilot/rights-manifest-v2.json')) {
  return BASE_IDS.map((id) => {
    const p = pilot.assets.find((a) => a.asset_id === id);
    const v = v2.assets.find((a) => a.asset_id === id);
    const a = p ?? v;
    assert.ok(a, id + ' missing in the rights manifests');
    assert.equal(a.approval_scope, 'PRIVATE_INTERNAL_TEST_ONLY', id + ' not approved for the private test');
    assert.equal(a.source_audio_allowed, false);
    const sha256 = p ? p.technical_original_sha256 : v.technical.sha256;
    const bytes = p ? p.technical_original_bytes : v.technical.bytes;
    assert.match(sha256, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_BYTES, id + ' size');
    const url = new URL(a.download_url.replace(/^http:\/\//, 'https://'));
    assert.equal(url.protocol, 'https:');
    assert.ok(BASE_HOSTS.includes(url.hostname), `${url.hostname} not allow-listed`);
    // The film reads the 1080p proxy of P60-VID-003; the 4K original sits next to it.
    const file = id === 'P60-VID-003' ? 'pilot/.private-046/P60-VID-003.mp4' : V2_STAGE_FILES[id];
    assert.ok(file, id + ' has no stage path');
    return { id, url: url.href, bytes, sha256, file };
  });
}

export async function restoreBase({ root, plan = basePlan(), fetchImpl = fetch } = {}) {
  const stageRoot = join(resolve(root, '.private-046'), 'stage');
  privateDirectory(resolve(root, '.private-046'));
  privateDirectory(stageRoot);
  const results = [];
  for (const item of plan) {
    const file = join(stageRoot, item.file);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (existsSync(file)) {
      assert.equal(lstatSync(file).size, item.bytes, item.id + ' existing file has the wrong size');
      assert.equal(fileSha(file), item.sha256, item.id + ' existing file has the wrong SHA-256');
      console.log('063 RESTORE KEPT (verified): ' + item.id);
      results.push({ id: item.id, status: 'kept' });
      continue;
    }
    const part = file + '.part';
    rmSync(part, { force: true });
    try {
      const got = await downloadTo(item.url, part, MAX_BYTES, fetchImpl);
      assert.equal(got.bytes, item.bytes, 'size differs from the manifest');
      assert.equal(got.sha256, item.sha256, 'SHA-256 differs from the manifest');
      renameSync(part, file);
      console.log('063 RESTORE STAGED + SHA VERIFIED: ' + item.id);
      results.push({ id: item.id, status: 'staged' });
    } catch (error) {
      rmSync(part, { force: true });
      const reason = String(error?.message ?? error).split('\n')[0].slice(0, 160);
      console.log(`063 RESTORE FAILED: ${item.id} (${reason})`);
      results.push({ id: item.id, status: 'failed', reason });
    }
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  try {
    assert.ok(process.argv.length === 3 && ['--check', '--restore'].includes(mode), 'use --check or --restore');
    const plan = basePlan();
    if (mode === '--check') {
      for (const item of plan) console.log(`063 RESTORE PLAN: ${item.id} ${item.bytes} bytes -> ${item.file}`);
      console.log(`063 RESTORE CHECK PASS: ${plan.length} base sources + approved 063 clips; no downloads, no writes`);
    } else {
      assert.equal(process.env.BDA_FILM_063_RESTORE, 'TRUE', 'explicit BDA_FILM_063_RESTORE=TRUE required');
      const root = process.env.BDA_FILM_063_RESTORE_ROOT ?? '/work';
      const base = await restoreBase({ root });
      const clips = await stageApproved({ root });
      const failed = [...base, ...clips].filter((r) => r.status === 'failed');
      console.log(`063 RESTORE: ${base.length - base.filter((r) => r.status === 'failed').length}/${base.length} base sources, ` +
        `${clips.length - clips.filter((r) => r.status === 'failed').length}/${clips.length} film clips verified`);
      if (failed.length) {
        console.error('063 RESTORE INCOMPLETE: ' + failed.map((r) => `${r.id} (${r.reason})`).join('; ').slice(0, 800) +
          ' - rerun resumes; verified files are kept');
        process.exitCode = 2;
      }
    }
  } catch (error) {
    console.error('063 RESTORE NO-GO: ' + String(error?.message ?? error).slice(0, 400));
    process.exitCode = 1;
  }
}
