import { openDatabase, rebuildTopicClusters } from '@bluedotatlas/db';
import { defaultWorkerName, runIngestionTick } from './ingest-083.js';

// Roadmap 083: news ingestion loop. BDA_INGEST_ONCE=1 runs a single tick (CI, cron).
// Several instances may run at once: leases and the duplicate lock keep imports single.
const TICK_MS = 60_000;
const controller = new AbortController();
process.on('SIGTERM', () => controller.abort());
process.on('SIGINT', () => controller.abort());

async function main() {
  const conn = openDatabase();
  const worker = defaultWorkerName();
  try {
    do {
      const results = await runIngestionTick(conn, { worker, signal: controller.signal });
      for (const r of results) {
        // Source name, outcome and counts only: no addresses, no keys, no feed content.
        process.stdout.write(
          `083 ${r.outcome} "${r.name.slice(0, 80)}" new=${r.entriesNew}/${r.entriesTotal} next=${r.nextFetchAt ?? '-'}\n`,
        );
      }
      // Roadmap 086: new items → rebuild the topic clusters of the last 30 days.
      if (results.some((r) => r.entriesNew > 0)) {
        try {
          const built = await rebuildTopicClusters(conn);
          process.stdout.write(
            `086 clusters=${built.clusters} multi=${built.multiItemClusters} items=${built.items}\n`,
          );
        } catch {
          process.stderr.write('086 cluster rebuild failed; ingestion continues\n');
        }
      }
      if (process.env.BDA_INGEST_ONCE === '1') break;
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
  process.stderr.write('083 ingestion worker failed; check isolated diagnostics\n');
  process.exitCode = 1;
});
