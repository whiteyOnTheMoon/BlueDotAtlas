import { openDatabase } from '@bluedotatlas/db';
import { defaultWorkerName } from './ingest-083.js';
import { cleanupQuarantine, openMediaStorage, runMediaTick } from './media-103.js';

// Roadmap 103 (DEC-153): media worker loop. Checks quarantined uploads; BDA_MEDIA_ONCE=1 runs
// a single tick (CI, control run). Logs carry ids, outcomes and problem codes only.
const TICK_MS = 15_000;
const CLEANUP_EVERY = 240; // ticks (about an hour)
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
      if (tick++ % CLEANUP_EVERY === 0) {
        try {
          const report = await cleanupQuarantine(conn, storage);
          if (report.removed.length)
            process.stdout.write(`103 cleanup removed=${report.removed.length}\n`);
        } catch {
          process.stderr.write('103 quarantine cleanup failed; checks continue\n');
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
