import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  cancelRunningStudioRender,
  cancelStudioRender,
  claimStudioRender,
  createProject,
  enqueueStudioRender,
  failStudioRender,
  finishStudioRender,
  listStudioRenders,
  migrateDatabase,
  openDatabase,
  recoverStudioRenders,
  retryableStudioRender,
  StudioRenderActive,
  StudioRenderNotFound,
  StudioRenderState,
  studioRenderEnabled,
  studioRenderHeartbeat,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const manifest = (retryOf: string | null = null) => ({
  version: 'studio-render-137-v1',
  projectId: '',
  scenePlanVersion: 1,
  planHash: 'a'.repeat(64),
  scriptVersion: 1,
  takeId: randomUUID(),
  timingHash: 'b'.repeat(64),
  filmSeconds: 42,
  retryOf,
});

test('137: studio render flag only on VPS production identity or isolated tests', () => {
  const vps = {
    BDA_STUDIO_RENDER_137: 'TRUE',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://u@db:5432/bluedotatlas',
  };
  assert.equal(studioRenderEnabled(vps), true);
  assert.equal(studioRenderEnabled({ ...vps, CI: 'true' }), false);
  assert.equal(studioRenderEnabled({ ...vps, BDA_DB_TEST: '1' }), false);
  assert.equal(studioRenderEnabled({ ...vps, NODE_ENV: 'development' }), false);
  assert.equal(
    studioRenderEnabled({ ...vps, DATABASE_URL: 'postgresql://u@other:5432/bluedotatlas' }),
    false,
  );
  assert.equal(studioRenderEnabled({}), false);
  const t = {
    BDA_DB_TEST: '1',
    BDA_046_TEST_STORAGE_ROOT: '/tmp/bda-storage-028-x',
    DATABASE_URL: 'postgresql://u@127.0.0.1:5432/bda_test',
  };
  assert.equal(studioRenderEnabled(t), true);
  assert.equal(studioRenderEnabled({ ...t, BDA_046_TEST_STORAGE_ROOT: '' }), false);
  assert.equal(
    studioRenderEnabled({ ...t, DATABASE_URL: 'postgresql://u@127.0.0.1:5432/prod' }),
    false,
  );
});

test('137: queue, cancel, claim, heartbeat, fail, retry, finish, recover and append-only log', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    // Other tests must not leave queued studio renders that the claim below would pick.
    await conn.pool.query(
      `UPDATE render_jobs SET status = 'cancelled', finished_at = NOW()
       WHERE status IN ('queued', 'running') AND manifest->>'kind' = 'studio_film_137'`,
    );
    const { project } = await createProject(conn, { title: 'Studio 137 ' + randomUUID() });
    const m = () => ({ ...manifest(), projectId: project.id });
    await assert.rejects(enqueueStudioRender(conn, randomUUID(), m()), StudioRenderNotFound);

    // 1) queued job, second start refused, cancel at once
    const a = await enqueueStudioRender(conn, project.id, m());
    await assert.rejects(enqueueStudioRender(conn, project.id, m()), (e: unknown) => {
      assert.ok(e instanceof StudioRenderActive);
      assert.equal(e.jobId, a.jobId);
      return true;
    });
    assert.deepEqual(await cancelStudioRender(conn, project.id, a.jobId), {
      status: 'cancelled',
    });
    await assert.rejects(cancelStudioRender(conn, project.id, a.jobId), StudioRenderState);
    await assert.rejects(cancelStudioRender(conn, project.id, randomUUID()), StudioRenderNotFound);
    assert.equal(await claimStudioRender(conn), null);
    let [ja] = await listStudioRenders(conn, project.id);
    assert.equal(ja!.status, 'cancelled');
    assert.deepEqual(
      ja!.events.map((e) => e.event),
      ['queued', 'cancel_requested', 'cancelled'],
    );

    // 2) retry of the cancelled job; claim; heartbeat; running cancel; worker stops
    await retryableStudioRender(conn, project.id, a.jobId);
    const b = await enqueueStudioRender(conn, project.id, {
      ...m(),
      retryOf: a.jobId,
    });
    await assert.rejects(retryableStudioRender(conn, project.id, a.jobId), StudioRenderState);
    const cb = await claimStudioRender(conn);
    assert.equal(cb!.id, b.jobId);
    assert.equal(cb!.manifest.retryOf, a.jobId);
    assert.equal(cb!.manifest.kind, 'studio_film_137');
    assert.equal(await claimStudioRender(conn), null);
    assert.deepEqual(await studioRenderHeartbeat(conn, cb!, 40, 'Shot 2/5'), {
      owned: true,
      cancel: false,
    });
    assert.deepEqual(await cancelStudioRender(conn, project.id, b.jobId), {
      status: 'cancelling',
    });
    assert.deepEqual(await studioRenderHeartbeat(conn, cb!, 30), { owned: true, cancel: true });
    assert.equal(
      await studioRenderHeartbeat(conn, { ...cb!, leaseToken: randomUUID() }, 50).then(
        (r) => r.owned,
      ),
      false,
    );
    assert.equal(await cancelRunningStudioRender(conn, cb!), true);
    assert.equal(await cancelRunningStudioRender(conn, cb!), false);
    let [jb] = await listStudioRenders(conn, project.id);
    assert.equal(jb!.status, 'cancelled');
    assert.equal(jb!.progressPct, 40, 'progress never moves backwards');
    assert.deepEqual(
      jb!.events.map((e) => e.event),
      ['retry', 'queued', 'started', 'progress', 'cancel_requested', 'cancelled'],
    );

    // 3) a failed run, retried; the retry succeeds
    const c = await enqueueStudioRender(conn, project.id, { ...m(), retryOf: b.jobId });
    const cc = await claimStudioRender(conn);
    assert.equal(await failStudioRender(conn, cc!, 'render_failed', 'ffmpeg exited 1'), true);
    await assert.rejects(retryableStudioRender(conn, project.id, b.jobId), StudioRenderState);
    await retryableStudioRender(conn, project.id, c.jobId);
    const d = await enqueueStudioRender(conn, project.id, { ...m(), retryOf: c.jobId });
    const cd = await claimStudioRender(conn);
    assert.equal(cd!.id, d.jobId);
    const file = {
      storageKey: `rendered/jobs/${d.jobId}.mp4`,
      sha256: 'c'.repeat(64),
      sizeBytes: 123456,
      durationMs: 42000,
    };
    await assert.rejects(
      finishStudioRender(conn, cd!, { ...file, storageKey: 'rendered/jobs/x.mp4' }),
      /invalid committed output/,
    );
    assert.equal(await finishStudioRender(conn, { ...cd!, leaseToken: randomUUID() }, file), false);
    assert.equal(await finishStudioRender(conn, cd!, file), true);
    await assert.rejects(retryableStudioRender(conn, project.id, d.jobId), StudioRenderState);
    const jobs = await listStudioRenders(conn, project.id);
    assert.deepEqual(
      jobs.map((j) => j.status),
      ['succeeded', 'failed', 'cancelled', 'cancelled'],
    );
    assert.equal(jobs[1]!.errorCode, 'render_failed');
    assert.deepEqual(jobs[0]!.video, { id: d.videoId, ready: true, durationMs: 42000 });
    assert.equal(jobs[0]!.progressPct, 100);
    assert.equal(jobs[0]!.events.at(-1)!.event, 'succeeded');
    const art = await conn.pool.query(
      `SELECT a.storage_key, a.checksum_sha256 FROM videos v
       JOIN artifacts a ON a.id = v.final_artifact_id WHERE v.id = $1::uuid`,
      [d.videoId],
    );
    assert.deepEqual(art.rows[0], { storage_key: file.storageKey, checksum_sha256: file.sha256 });

    // 4) a dead worker: the lease expires, recovery marks the job failed (no auto retry)
    const e = await enqueueStudioRender(conn, project.id, m());
    const ce = await claimStudioRender(conn);
    await conn.pool.query(
      `UPDATE render_jobs SET lease_expires_at = NOW() - interval '1 second' WHERE id = $1::uuid`,
      [e.jobId],
    );
    assert.equal(await recoverStudioRenders(conn), 1);
    assert.equal((await studioRenderHeartbeat(conn, ce!, 60)).owned, false);
    [ja] = await listStudioRenders(conn, project.id);
    assert.equal(ja!.status, 'failed');
    assert.equal(ja!.errorCode, 'lease_expired');
    assert.equal(await claimStudioRender(conn), null);
    [jb] = await listStudioRenders(conn, project.id, 1);
    assert.equal(jb!.id, e.jobId);

    // 5) the log is append-only
    await assert.rejects(
      conn.pool.query(`UPDATE render_job_events SET message = 'x' WHERE job_id = $1::uuid`, [
        e.jobId,
      ]),
    );
    await assert.rejects(
      conn.pool.query(`DELETE FROM render_job_events WHERE job_id = $1::uuid`, [e.jobId]),
    );
    const audit = await conn.pool.query(
      `SELECT count(*)::int AS n FROM audit_events
       WHERE project_id = $1::uuid AND event_type = 'project.render_started'`,
      [project.id],
    );
    assert.equal(audit.rows[0].n, 5);
  } finally {
    await conn.pool.end();
  }
});
