import { setTimeout as delay } from 'node:timers/promises';
import { runStudioRender137Once } from './studio-render-137.js';

/**
 * Roadmap 137: one bounded studio render consumer, one job at a time. It polls the queue, so a
 * started render runs to its end whatever happens to the browser that started it.
 */
const controller = new AbortController();
process.on('SIGTERM', () => controller.abort());
process.on('SIGINT', () => controller.abort());

async function main() {
  while (!controller.signal.aborted) {
    await runStudioRender137Once(controller.signal).catch((error: unknown) => {
      process.stderr.write('137 studio render cycle failed: ' + String(error) + '\n');
    });
    if (!controller.signal.aborted)
      await delay(Number(process.env.BDA_STUDIO_RENDER_POLL_MS ?? 5000), undefined, {
        signal: controller.signal,
      }).catch(() => {});
  }
}

void main();
