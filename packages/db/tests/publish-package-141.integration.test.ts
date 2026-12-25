import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  claimStudioRender,
  createProject,
  enqueueStudioRender,
  finishStudioRender,
  getPublishPackage,
  getThumbnail,
  jpegSize,
  latestFinishedRender,
  migrateDatabase,
  openDatabase,
  PublishPackageConflict,
  PublishPackageInvalid,
  savePublishPackage,
  saveThumbnail,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

/** A minimal JPEG header (SOI + SOF0 with the given size), padded to `size` bytes. */
function fakeJpeg(width: number, height: number, size = 4000) {
  const head = Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    0x03,
    0x01,
    0x22,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
  ]);
  return Buffer.concat([head, Buffer.alloc(size - head.length - 2), Buffer.from([0xff, 0xd9])]);
}

test('141: publish package versions, thumbnail checks and approval', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    await conn.pool.query(
      `UPDATE render_jobs SET status = 'cancelled', finished_at = NOW()
       WHERE status IN ('queued', 'running') AND manifest->>'kind' = 'studio_film_137'`,
    );
    const { project } = await createProject(conn, { title: 'Publish 141 ' + randomUUID() });
    assert.equal(await latestFinishedRender(conn, project.id), null);
    const job = await enqueueStudioRender(conn, project.id, {
      version: 'studio-render-137-v1',
      projectId: project.id,
      scenePlanVersion: 3,
      planHash: 'a'.repeat(64),
      scriptVersion: 7,
      takeId: randomUUID(),
      timingHash: 'b'.repeat(64),
      filmSeconds: 42,
      retryOf: null,
    });
    const claim = await claimStudioRender(conn);
    assert.equal(claim!.id, job.jobId);
    await finishStudioRender(conn, claim!, {
      storageKey: `rendered/jobs/${job.jobId}.mp4`,
      sha256: 'c'.repeat(64),
      sizeBytes: 1000,
      durationMs: 42000,
    });
    const render = await latestFinishedRender(conn, project.id);
    assert.deepEqual(
      { ...render, finishedAt: null },
      {
        jobId: job.jobId,
        videoId: job.videoId,
        scenePlanVersion: 3,
        scriptVersion: 7,
        durationMs: 42000,
        finishedAt: null,
      },
    );

    // Thumbnail: JPEG 1280×720 only, ≤ 2 MB.
    assert.deepEqual(jpegSize(fakeJpeg(1280, 720)), { width: 1280, height: 720 });
    assert.equal(jpegSize(Buffer.from('not a jpeg')), null);
    await assert.rejects(
      saveThumbnail(conn, project.id, job.jobId, Buffer.from('x'.repeat(2000))),
      PublishPackageInvalid,
    );
    await assert.rejects(
      saveThumbnail(conn, project.id, job.jobId, fakeJpeg(1920, 1080)),
      /1280×720/,
    );
    await assert.rejects(
      saveThumbnail(conn, project.id, randomUUID(), fakeJpeg(1280, 720)),
      PublishPackageInvalid,
    );
    const thumb = await saveThumbnail(conn, project.id, job.jobId, fakeJpeg(1280, 720));
    assert.match(thumb.sha256, /^[0-9a-f]{64}$/);
    assert.equal((await getThumbnail(conn, project.id, thumb.id))!.jpeg.length, 4000);
    assert.equal(await getThumbnail(conn, randomUUID(), thumb.id), null);

    // Package: append-only versions with an optimistic version check.
    const base = {
      renderJobId: job.jobId,
      title: 'Drought in Arkansas',
      description: 'Summary.\n\nSources\n• NOAA: https://www.noaa.gov/x',
      tags: ['Arkansas', 'drought'],
      parts: { version: 'publish-package-141-v1' },
      thumbnailId: null,
      status: 'draft' as const,
    };
    const v1 = await savePublishPackage(conn, project.id, { ...base, expectedVersion: 0 });
    assert.equal(v1.version, 1);
    await assert.rejects(
      savePublishPackage(conn, project.id, { ...base, expectedVersion: 0 }),
      (e: unknown) => e instanceof PublishPackageConflict && e.currentVersion === 1,
    );
    await assert.rejects(
      savePublishPackage(conn, project.id, { ...base, status: 'approved', expectedVersion: 1 }),
      /needs a thumbnail/,
    );
    await assert.rejects(
      savePublishPackage(conn, project.id, {
        ...base,
        thumbnailId: randomUUID(),
        expectedVersion: 1,
      }),
      /does not belong/,
    );
    const v2 = await savePublishPackage(conn, project.id, {
      ...base,
      title: 'Drought in Arkansas: why the rivers fell',
      thumbnailId: thumb.id,
      status: 'approved',
      expectedVersion: 1,
    });
    assert.equal(v2.status, 'approved');
    const latest = await getPublishPackage(conn, project.id);
    assert.equal(latest!.version, 2);
    assert.equal(latest!.title, 'Drought in Arkansas: why the rivers fell');
    assert.deepEqual(latest!.tags, ['Arkansas', 'drought']);

    // The database refuses an approved package without a thumbnail and an over-long title.
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO publish_packages (project_id, version, render_job_id, title, description,
           tags, parts, status) VALUES ($1, 9, $2, 'x', '', '[]', '{}', 'approved')`,
        [project.id, job.jobId],
      ),
      /publish_packages_bounded/,
    );
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO publish_packages (project_id, version, render_job_id, title, description,
           tags, parts, status) VALUES ($1, 9, $2, $3, '', '[]', '{}', 'draft')`,
        [project.id, job.jobId, 'x'.repeat(101)],
      ),
      /publish_packages_bounded/,
    );
  } finally {
    await conn.pool.end();
  }
});
