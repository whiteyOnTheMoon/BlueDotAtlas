import { importFilm063 } from './import-063.js';

// Usage: node apps/worker/dist/run-import-063.js <projectId> <v1|v2|v2g>
const [projectId, variant] = process.argv.slice(2);
importFilm063(projectId ?? '', variant ?? '')
  .then((r) => {
    process.stdout.write(
      `063 IMPORT: open /admin/projects/${projectId}/video (video ${r.videoId})\n`,
    );
  })
  .catch((error: unknown) => {
    process.stderr.write(
      '063 IMPORT NO-GO: ' +
        String(error instanceof Error ? error.message : error).slice(0, 400) +
        '\n',
    );
    process.exitCode = 1;
  });
