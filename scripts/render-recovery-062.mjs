// Roadmap 062: error handling and resume for long renders.
// - Every finished part is recorded in a parts manifest (frames, bytes, SHA-256) under the
//   render fingerprint. On resume only parts whose file still matches its manifest entry are
//   reused; anything else (unlisted, changed, truncated, foreign fingerprint) is discarded.
// - Failures are classified: transient ones (timeout, stop, disk full, interrupted download)
//   are retried with the finished parts kept; permanent ones (missing source, QA failure,
//   changed inputs) stop at once. A failure never produces a film marked as finished:
//   the film and its receipt are only written after the independent gates passed.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PARTS_MANIFEST = 'parts.json';

/** Failure codes: code → [retry, what happens to the work folder]. */
export const FAILURES = Object.freeze({
  source_missing: [false, 'keep', 'A source file is missing or unreadable'],
  download_incomplete: [true, 'keep', 'A download stopped early or does not match its checksum'],
  disk_full: [true, 'free', 'No space left; intermediates are removed, finished parts kept'],
  timeout: [true, 'keep', 'A step ran longer than its limit'],
  stopped: [true, 'keep', 'Render stopped (signal, worker stop, lost lease)'],
  inputs_changed: [false, 'keep', 'Work folder belongs to a different render'],
  qa_failed: [false, 'keep', 'Independent film gate failed (frames, streams, decode)'],
  unknown: [false, 'keep', 'Unclassified error'],
});

/** Maps an error to a failure code (errno first, then known renderer messages). */
export function classifyRenderFailure(error) {
  const code = error?.code;
  const text = String(error?.message ?? error);
  if (code === 'ENOENT' || code === 'EACCES' || /No such file or directory/.test(text)) return 'source_missing';
  if (code === 'ENOSPC' || code === 'EDQUOT' || /No space left on device|Disk quota exceeded/.test(text)) return 'disk_full';
  if (code === 'ETIMEDOUT' || /ETIMEDOUT|timed out/i.test(text)) return 'timeout';
  if (code === 'ERR_DOWNLOAD_INCOMPLETE' || /download (incomplete|truncated)|checksum mismatch/i.test(text)) return 'download_incomplete';
  if (code === 'ABORT_ERR' || /INJECTED STOP|aborted|stopped|lost lease|SIGTERM|SIGINT/i.test(text)) return 'stopped';
  if (/different render|inputs changed/.test(text)) return 'inputs_changed';
  if (/full decode|expected \d+ frames|audio spans|every part rendered/.test(text)) return 'qa_failed';
  return 'unknown';
}

/** Streaming SHA-256 of a file. */
export function sha256Of(path) {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1 << 20);
  const fd = openSync(path, 'r');
  try {
    for (let n; (n = readSync(fd, buffer, 0, buffer.length, null)) > 0;) hash.update(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function readManifest(work) {
  const file = join(work, PARTS_MANIFEST);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Records a finished part (atomic manifest update: write .tmp, then rename). */
export function recordPart(work, fingerprint, k, file, frames) {
  const manifest = readManifest(work) ?? { schema: 1, fingerprint, parts: {} };
  if (manifest.fingerprint !== fingerprint) throw new Error('parts manifest belongs to a different render (inputs changed)');
  manifest.parts[String(k)] = { file: file.split('/').at(-1), frames, bytes: statSync(file).size, sha256: sha256Of(file) };
  const tmp = join(work, PARTS_MANIFEST + '.tmp');
  writeFileSync(tmp, JSON.stringify(manifest, null, 1) + '\n', { mode: 0o600 });
  renameSync(tmp, join(work, PARTS_MANIFEST));
}

/**
 * Finished parts that may be reused. A part counts only if the manifest (same fingerprint)
 * lists it and the file still has the recorded size and SHA-256. Part files that fail are
 * deleted; so are part files the manifest does not know.
 */
export function verifiedParts(work, fingerprint, partFile, count) {
  const manifest = readManifest(work);
  const done = new Set();
  const dropped = [];
  const listed = manifest?.fingerprint === fingerprint ? manifest.parts : {};
  for (let k = 0; k < count; k++) {
    const file = partFile(k);
    if (!existsSync(file)) continue;
    const entry = listed[String(k)];
    const ok = entry && statSync(file).size === entry.bytes && sha256Of(file) === entry.sha256;
    if (ok) done.add(k);
    else {
      rmSync(file, { force: true });
      dropped.push({ part: k, reason: entry ? 'changed since it was recorded' : 'not in the parts manifest' });
    }
  }
  if (manifest && manifest.fingerprint === fingerprint) {
    // Forget entries whose file is gone, so the manifest never claims more than exists.
    for (const key of Object.keys(manifest.parts)) if (!done.has(Number(key))) delete manifest.parts[key];
    const tmp = join(work, PARTS_MANIFEST + '.tmp');
    writeFileSync(tmp, JSON.stringify(manifest, null, 1) + '\n', { mode: 0o600 });
    renameSync(tmp, join(work, PARTS_MANIFEST));
  }
  return { done, dropped };
}

/** After disk full: remove lossless shot intermediates and temporary files, keep finished parts. */
export function freeWorkSpace(work) {
  if (!existsSync(work)) return 0;
  let freed = 0;
  for (const name of readdirSync(work)) {
    if (/^shot-\d+\.mp4$/.test(name) || name.includes('.tmp') || name === 'joined.mp4') {
      const path = join(work, name);
      freed += statSync(path).isFile() ? statSync(path).size : 0;
      rmSync(path, { recursive: true, force: true });
    }
  }
  return freed;
}

/**
 * Runs a render with bounded retries. Transient failures are retried (finished parts stay);
 * permanent ones are returned at once. Never throws: the caller decides how to fail the job.
 */
export async function runWithRecovery(render, { maxAttempts = 3, work, onFailure = () => {}, wait = async () => {} } = {}) {
  const failures = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await render(attempt);
      return { ok: true, attempts: attempt, failures, result };
    } catch (error) {
      const code = classifyRenderFailure(error);
      const [retry, workAction] = FAILURES[code];
      if (workAction === 'free' && work) freeWorkSpace(work);
      const failure = { attempt, code, retry: retry && attempt < maxAttempts, message: String(error?.message ?? error).slice(0, 300) };
      failures.push(failure);
      onFailure(failure);
      if (!failure.retry) return { ok: false, attempts: attempt, failures, code };
      await wait(Math.min(30_000, 1_000 * 2 ** (attempt - 1)));
    }
  }
  return { ok: false, attempts: maxAttempts, failures, code: failures.at(-1)?.code ?? 'unknown' };
}
