import { youtubeEnv } from '@bluedotatlas/core/youtube-upload';
import { openDatabase } from '@bluedotatlas/db';
import { LocalStorage } from '@bluedotatlas/storage';
import { runUploadTick } from './youtube-upload-140.js';

// Roadmap 140 (DEC-189): `youtube-upload` loop. Uploads approved packages that the editor
// queued with "Upload to YouTube (private)" — one at a time, resumable. Internet to Google
// only; films read-only from the private media root. BDA_YOUTUBE_ONCE=1 runs a single tick.
const TICK_MS = 20_000;
const controller = new AbortController();
process.on('SIGTERM', () => controller.abort());
process.on('SIGINT', () => controller.abort());

async function main() {
  const { config, missing } = youtubeEnv(process.env);
  if (!config) {
    process.stderr.write(`140 youtube upload not configured: missing ${missing.join(', ')}\n`);
    process.exitCode = 1;
    return;
  }
  const conn = openDatabase();
  const storage = await LocalStorage.openRender046VpsReadRoot('/bda-media');
  try {
    do {
      const r = await runUploadTick(conn, { fetch, storage, config }).catch(() => {
        process.stderr.write('140 youtube upload tick failed\n');
        return null;
      });
      if (r)
        process.stdout.write(
          `140 UPLOAD ${r.result.toUpperCase()} ${r.id}${'code' in r ? ' ' + r.code : ''}\n`,
        );
      if (process.env.BDA_YOUTUBE_ONCE === '1') break;
      if (r) continue;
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
  process.stderr.write('140 youtube upload failed; check isolated diagnostics\n');
  process.exitCode = 1;
});
