// Roadmap 062: failure classification, parts manifest and bounded retry (no FFmpeg needed).
// The FFmpeg proof (corrupted part, unlisted part, disk full, bit-identical resume) runs in
// `node scripts/render-scene-v1.mjs --synthetic` (CI scene-render-v1-check.yml).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FAILURES, PARTS_MANIFEST, classifyRenderFailure, freeWorkSpace, recordPart, runWithRecovery, verifiedParts } from './render-recovery-062.mjs';

const err = (message, extra = {}) => Object.assign(new Error(message), extra);

test('failures are classified; only transient ones are retried', () => {
  const cases = [
    [err('open', { code: 'ENOENT' }), 'source_missing'],
    [err('ffmpeg failed (1): /bda-media/x.mp4: No such file or directory'), 'source_missing'],
    [err('write', { code: 'ENOSPC' }), 'disk_full'],
    [err('ffmpeg failed (1): Error writing trailer: No space left on device'), 'disk_full'],
    [err('ffmpeg failed (null, ETIMEDOUT): ', { code: 'ETIMEDOUT' }), 'timeout'],
    [err('download truncated at 12 MB'), 'download_incomplete'],
    [err('source checksum mismatch'), 'download_incomplete'],
    [err('046 film lost lease'), 'stopped'],
    [err('aborted', { code: 'ABORT_ERR' }), 'stopped'],
    [err('work folder belongs to a different render (inputs changed); refusing to resume'), 'inputs_changed'],
    [err('full decode clean: corrupt frame'), 'qa_failed'],
    [err('part 7: expected 45 frames (source too short?)'), 'qa_failed'],
    [err('something odd'), 'unknown'],
  ];
  for (const [error, code] of cases) assert.equal(classifyRenderFailure(error), code, error.message);
  assert.deepEqual(Object.entries(FAILURES).filter(([, f]) => f[0]).map(([c]) => c).sort(), ['disk_full', 'download_incomplete', 'stopped', 'timeout']);
});

function workDir() {
  const work = mkdtempSync(join(tmpdir(), 'bda-recovery-062-'));
  const partFile = (k) => join(work, `part-${String(k).padStart(4, '0')}.mp4`);
  for (let k = 0; k < 4; k++) {
    writeFileSync(partFile(k), Buffer.alloc(1000 + k, k + 1));
    recordPart(work, 'fp-1', k, partFile(k), 30);
  }
  return { work, partFile };
}

test('only parts listed in the manifest with matching size and SHA-256 are reused', () => {
  const { work, partFile } = workDir();
  try {
    const changed = readFileSync(partFile(1));
    changed[10] ^= 0xff;
    writeFileSync(partFile(1), changed);
    truncateSync(partFile(2), 500);
    writeFileSync(partFile(5), 'unlisted');
    const { done, dropped } = verifiedParts(work, 'fp-1', partFile, 6);
    assert.deepEqual([...done].sort(), [0, 3]);
    assert.deepEqual(dropped.map((d) => [d.part, d.reason]), [[1, 'changed since it was recorded'], [2, 'changed since it was recorded'], [5, 'not in the parts manifest']]);
    for (const k of [1, 2, 5]) assert.ok(!existsSync(partFile(k)), `part ${k} deleted`);
    const manifest = JSON.parse(readFileSync(join(work, PARTS_MANIFEST), 'utf8'));
    assert.deepEqual(Object.keys(manifest.parts).sort(), ['0', '3'], 'manifest never claims more than exists');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('parts of a different render are never reused', () => {
  const { work, partFile } = workDir();
  try {
    assert.throws(() => recordPart(work, 'fp-2', 9, partFile(0), 30), /different render/);
    const { done, dropped } = verifiedParts(work, 'fp-2', partFile, 4);
    assert.equal(done.size, 0);
    assert.equal(dropped.length, 4);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('freeing space removes intermediates but keeps finished parts', () => {
  const { work, partFile } = workDir();
  try {
    writeFileSync(join(work, 'shot-0003.mp4'), Buffer.alloc(5000));
    writeFileSync(join(work, 'part-0004.tmp.mp4'), Buffer.alloc(100));
    writeFileSync(join(work, 'joined.mp4'), Buffer.alloc(100));
    assert.equal(freeWorkSpace(work), 5200);
    assert.ok(existsSync(partFile(0)) && existsSync(join(work, PARTS_MANIFEST)));
    assert.ok(!existsSync(join(work, 'shot-0003.mp4')));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('transient failures are retried, permanent ones stop at once, nothing throws', async () => {
  const waits = [];
  const wait = async (ms) => waits.push(ms);
  let calls = 0;
  const flaky = await runWithRecovery(async (attempt) => {
    calls++;
    if (attempt === 1) throw err('ffmpeg failed (null, ETIMEDOUT): ', { code: 'ETIMEDOUT' });
    if (attempt === 2) throw err('write', { code: 'ENOSPC' });
    return { film: 'ok' };
  }, { wait });
  assert.deepEqual([flaky.ok, flaky.attempts, flaky.failures.map((f) => f.code), waits], [true, 3, ['timeout', 'disk_full'], [1000, 2000]]);
  assert.equal(calls, 3);

  const missing = await runWithRecovery(async () => {
    throw err('open', { code: 'ENOENT' });
  }, { wait });
  assert.deepEqual([missing.ok, missing.attempts, missing.code, missing.result], [false, 1, 'source_missing', undefined]);

  const qa = await runWithRecovery(async () => {
    throw err('full decode clean: broken');
  }, { wait });
  assert.deepEqual([qa.ok, qa.attempts, qa.code], [false, 1, 'qa_failed']);

  const stuck = await runWithRecovery(async () => {
    throw err('046 film lost lease');
  }, { wait, maxAttempts: 2 });
  assert.deepEqual([stuck.ok, stuck.attempts, stuck.failures.map((f) => f.retry)], [false, 2, [true, false]]);
});
