import { openDatabase } from '@bluedotatlas/db';
import { defaultWorkerName } from './ingest-083.js';
import { openMediaStorage } from './media-103.js';
import { fetchRegistry, runFetchTick } from './media-fetch-105.js';

// Roadmap 105 (DEC-155): `media-fetch` loop. Downloads requested provider files into
// temp/fetch (internet via the provider host allowlist, no ffmpeg); the media worker checks
// them. BDA_MEDIA_ONCE=1 runs a single tick. Logs carry asset ids and reason codes only.
const TICK_MS = 20_000;
const controller = new AbortController();
process.on('SIGTERM', () => controller.abort());
process.on('SIGINT', () => controller.abort());

async function main() {
  const conn = openDatabase();
  const storage = await openMediaStorage();
  const registry = fetchRegistry();
  const worker = 'media-fetch-' + defaultWorkerName();
  try {
    do {
      for (const r of await runFetchTick(conn, storage, registry, worker)) {
        process.stdout.write(
          `105 fetch ${r.result} ${r.assetId}${r.reason ? ' ' + r.reason : ''}\n`,
        );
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
  process.stderr.write('105 media fetch failed; check isolated diagnostics\n');
  process.exitCode = 1;
});
