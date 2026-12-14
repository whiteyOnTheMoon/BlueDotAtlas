import { openDatabase } from '@bluedotatlas/db';
import { defaultWorkerName } from './ingest-083.js';
import { openMediaStorage, runMediaTick } from './media-103.js';
import { expireAndCleanCache, runCacheCheckTick, verifyCache } from './media-cache-105.js';

// Roadmap 103 (DEC-153): media worker loop. Checks quarantined uploads and (105, DEC-155)
// downloaded provider files for the cache, verifies cached files and expires unreferenced
// ones. BDA_MEDIA_ONCE=1 runs a single tick (CI, control run). Logs carry ids, outcomes and
// problem codes only.
const TICK_MS = 15_000;
const CLEANUP_EVERY = 240; // ticks (about an hour)
const VERIFY_EVERY = 20; // ticks (about five minutes)
const controller = new AbortController();
process.on('SIGTERM', () => controller.abort());
process.on('SIGINT', () => controller.abort());

async function main() {
  const conn = openDatabase();
  const storage = await openMediaStorage();
  const worker = 'media-' + defaultWorkerName();
  let tick = 0;
  try {
    do {
      for (const r of await runMediaTick(conn, storage, worker)) {
        process.stdout.write(
          `103 ${r.status} ${r.id}${r.problems.length ? ' ' + r.problems.join(',') : ''}\n`,
        );
      }
      for (const r of await runCacheCheckTick(conn, storage, worker)) {
        process.stdout.write(`105 ${r.result} ${r.assetId}${r.reason ? ' ' + r.reason : ''}\n`);
      }
      if (tick % VERIFY_EVERY === 0) {
        for (const r of await verifyCache(conn, storage)) {
          if (r.result !== 'ok') process.stdout.write(`105 ${r.result} ${r.assetId} refetch\n`);
        }
      }
      if (tick++ % CLEANUP_EVERY === 0) {
        try {
          const report = await expireAndCleanCache(conn, storage);
          if (report.removed.length || report.expired.length)
            process.stdout.write(
              `103/105 cleanup expired=${report.expired.length} removed=${report.removed.length}\n`,
            );
        } catch {
          process.stderr.write('103/105 cleanup failed; checks continue\n');
        }
      }
      if (process.env.BDA_MEDIA_ONCE === '1') break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, TICK_MS);
        controller.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    } while (!controller.signal.aborted);
  } finally {
    await conn.pool.end();
  }
}

main().catch(() => {
  process.stderr.write('103 media worker failed; check isolated diagnostics\n');
  process.exitCode = 1;
});
