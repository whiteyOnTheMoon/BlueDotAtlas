import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createProject, migrateDatabase, openDatabase } from '@bluedotatlas/db';
import { FILM_063_IMPORT_MANIFEST, film063JobId } from '@bluedotatlas/db/film-063';
import { assertRender046ExecutionEnvironment } from '@bluedotatlas/db/queue-046';
import { importFilm063 } from '../src/import-063.js';

assertRender046ExecutionEnvironment('pilot_film');
const storageRoot = await mkdtemp(join(tmpdir(), 'bda-storage-028-063-import-'));
const filmDir = await mkdtemp(join(tmpdir(), 'bda-063-film-'));
process.env.BDA_046_TEST_STORAGE_ROOT = storageRoot;
process.env.BDA_FILM_063_IMPORT_DIR = filmDir;
after(async () => {
  await rm(storageRoot, { recursive: true, force: true });
  await rm(filmDir, { recursive: true, force: true });
});

const film = join(filmDir, 'scene-v1.mp4');
const make = spawnSync('ffmpeg', [
  '-v',
  'error',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'color=c=0x204060:s=1920x1080:r=30:d=61',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=440:sample_rate=48000:duration=61',
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  '-crf',
  '45',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
  '-b:a',
  '64k',
  '-shortest',
  '-movflags',
  '+faststart',
  film,
]);
assert.equal(make.status, 0, String(make.stderr));
const bytes = readFileSync(film);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const receipt = {
  schema: 1,
  renderer: 'scene-v1',
  sha256,
  bytes: bytes.byteLength,
  frames: 1830,
  publicationAuthorized: false,
};
const writeReceipt = (r: object) => writeFileSync(film + '.receipt.json', JSON.stringify(r));

test('063 import: private copy + atomic registration, idempotent, visible to the 047 query', async () => {
  const connection = openDatabase();
  try {
    await migrateDatabase(connection);
    const project = await createProject(connection, { title: '063 private film import' });
    const projectId = project.project.id;

    await assert.rejects(importFilm063(projectId, 'v9'), /unknown variant/);
    await assert.rejects(importFilm063('not-a-uuid', 'v2g'), /UUID/);
    writeReceipt({ ...receipt, sha256: 'a'.repeat(64) });
    await assert.rejects(importFilm063(projectId, 'v2g'), /differs from its render receipt/);
    writeReceipt({ ...receipt, publicationAuthorized: true });
    await assert.rejects(importFilm063(projectId, 'v2g'), /receipt invalid/);
    writeReceipt({ ...receipt, frames: 1829 });
    await assert.rejects(importFilm063(projectId, 'v2g'), /frame count/);

    writeReceipt(receipt);
    const first = await importFilm063(projectId, 'v2g');
    assert.equal(first.created, true);
    assert.equal(first.jobId, film063JobId(sha256, projectId));
    const stored = readFileSync(join(storageRoot, 'rendered', 'jobs', first.jobId + '.mp4'));
    assert.equal(
      createHash('sha256').update(stored).digest('hex'),
      sha256,
      'byte-identical private copy',
    );

    const again = await importFilm063(projectId, 'v2g');
    assert.deepEqual(
      { videoId: again.videoId, jobId: again.jobId, created: again.created },
      { videoId: first.videoId, jobId: first.jobId, created: false },
    );

    const other = await createProject(connection, { title: '063 second project' });
    const second = await importFilm063(other.project.id, 'v2g');
    assert.equal(second.created, true, 'the same film may also go to another project');
    assert.notEqual(second.jobId, first.jobId);

    // Same conditions as the 047 preview query (apps/web/src/lib/video-047.ts).
    const rows = await connection.pool.query<{
      title: string;
      status: string;
      rights: string;
      duration: number;
      key: string;
      job: string;
      published: Date | null;
    }>(
      `SELECT vd.title, vd.status, a.rights_status AS rights, vd.duration_ms AS duration,
              a.storage_key AS key, r.status AS job, vd.published_at AS published
       FROM videos vd JOIN artifacts a ON a.id = vd.final_artifact_id
       JOIN render_jobs r ON r.video_id = vd.id AND r.status = 'succeeded'
       WHERE vd.project_id = $1::uuid AND a.storage_key LIKE 'rendered/jobs/%' AND r.manifest = $2::jsonb`,
      [projectId, JSON.stringify(FILM_063_IMPORT_MANIFEST)],
    );
    assert.equal(rows.rows.length, 1, 'exactly one video after two imports');
    const row = rows.rows[0]!;
    assert.equal(row.status, 'rendered');
    assert.equal(row.rights, 'unreviewed');
    assert.equal(row.published, null);
    assert.match(row.title, /v2g \(private, not for publication\)/);
    assert.ok(Math.abs(row.duration - 61_000) < 200, 'duration from ffprobe');
    assert.equal(row.key, `rendered/jobs/${first.jobId}.mp4`);
  } finally {
    await connection.pool.end();
  }
});
