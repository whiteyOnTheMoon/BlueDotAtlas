import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import {
  approvals,
  changeWizardStep,
  createProject,
  listDashboard,
  migrateDatabase,
  openDatabase,
  renderJobs,
  videos,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('068 dashboard: new project starts no render; cards show topic, tempo, approval level and links', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const fresh = await createProject(conn, { title: 'Dashboard fresh 068' });
    const busy = await createProject(conn, { title: 'Dashboard rendered 068' });

    // A new project never queues a render job by itself.
    const freshJobs = await conn.db
      .select()
      .from(renderJobs)
      .where(eq(renderJobs.projectVersionId, fresh.version.id));
    assert.equal(freshJobs.length, 0);

    // Topic from the "New Video" brief (step 1 notes).
    await changeWizardStep(conn, busy.project.id, 1, {
      notes: '\n  Pacific hurricane season 2026  \nmore details',
      expectedRevision: 0,
    });

    // A finished 10-minute render that took 115 minutes, with script + rights approved.
    const [video] = await conn.db
      .insert(videos)
      .values({
        projectId: busy.project.id,
        projectVersionId: busy.version.id,
        title: 'Rendered',
        status: 'rendered',
        durationMs: 10 * 60_000,
      })
      .returning();
    const start = new Date('2026-12-01T10:00:00Z');
    await conn.db.insert(renderJobs).values({
      projectVersionId: busy.version.id,
      videoId: video.id,
      status: 'succeeded',
      progressPct: 100,
      attempt: 1,
      startedAt: start,
      finishedAt: new Date(start.getTime() + 115 * 60_000),
    });
    const decided = new Date();
    await conn.db.insert(approvals).values([
      {
        projectVersionId: busy.version.id,
        scope: 'script',
        status: 'approved',
        decidedAt: decided,
      },
      {
        projectVersionId: busy.version.id,
        scope: 'rights',
        status: 'approved',
        decidedAt: decided,
      },
      {
        projectVersionId: busy.version.id,
        scope: 'publish',
        status: 'approved',
        decidedAt: decided,
      },
    ]);

    const cards = await listDashboard(conn, { limit: 100, offset: 0 });
    const f = cards.find((c) => c.id === fresh.project.id);
    const b = cards.find((c) => c.id === busy.project.id);
    assert.ok(f && b);
    assert.equal(f.topic, null);
    assert.equal(f.statusLabel, 'Draft');
    assert.deepEqual(f.renderTempo, { state: 'none', label: 'No render yet' });
    assert.equal(f.approvalLabel, 'No approval yet');
    assert.deepEqual(f.links, {
      open: `/admin/projects/${fresh.project.id}`,
      studio: `/admin/projects/${fresh.project.id}/studio/new-video`,
      video: null,
    });

    assert.equal(b.topic, 'Pacific hurricane season 2026');
    assert.equal(b.renderTempo.state, 'succeeded');
    assert.equal(b.renderTempo.label, '11.5 min per film minute');
    // "publish" without "render" does not skip the ladder.
    assert.equal(b.approvalLevel, 'rights');
    assert.equal(b.approvalLabel, 'Rights cleared');
    assert.equal(b.links.video, null, 'no final artifact yet → no video quick link');
    assert.ok(b.lastChangedAt.getTime() >= f.lastChangedAt.getTime() - 60_000);

    // Reading the dashboard is side-effect free: still no job for the fresh project.
    const after = await conn.db
      .select()
      .from(renderJobs)
      .where(eq(renderJobs.projectVersionId, fresh.version.id));
    assert.equal(after.length, 0);
    // Pagination is bounded.
    assert.ok((await listDashboard(conn, { limit: 1, offset: 0 })).length <= 1);
  } finally {
    await conn.pool.end();
  }
});
