import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  BriefConflict,
  BriefLocked,
  createProject,
  getProjectBrief,
  migrateDatabase,
  openDatabase,
  saveProjectBrief,
  transitionProjectStatus,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('131: new video basics are stored with the project, versioned, audited and locked in review', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    // 1. Created with the basics in one transaction; no render job, no lifecycle move.
    const { project } = await createProject(conn, {
      title: 'Brief 131 ' + tag,
      brief: { language: 'de', targetMinutes: 9, note: 'Long form with maps' },
    });
    let brief = await getProjectBrief(conn, project.id);
    assert.deepEqual(
      {
        title: brief.title,
        revision: brief.revision,
        language: brief.language,
        targetMinutes: brief.targetMinutes,
        note: brief.note,
        locked: brief.locked,
      },
      {
        title: 'Brief 131 ' + tag,
        revision: 1,
        language: 'de',
        targetMinutes: 9,
        note: 'Long form with maps',
        locked: false,
      },
    );
    const jobs = await conn.pool.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM render_jobs j JOIN project_versions v ON v.id = j.project_version_id
       WHERE v.project_id = $1`,
      [project.id],
    );
    assert.equal(jobs.rows[0]?.n, 0);
    const moves = await conn.pool.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM project_lifecycle_events WHERE project_id = $1`,
      [project.id],
    );
    assert.equal(moves.rows[0]?.n, 0);

    // 2. Defaults without basics (as for projects created before 131).
    const { project: plain } = await createProject(conn, { title: 'Plain 131 ' + tag });
    const plainBrief = await getProjectBrief(conn, plain.id);
    assert.equal(plainBrief.language, 'en');
    assert.equal(plainBrief.targetMinutes, null);
    assert.equal(plainBrief.revision, 1);

    // 3. A change is the next revision and renames the project; an unchanged set saves nothing.
    let saved = await saveProjectBrief(conn, project.id, {
      title: 'Brief 131 renamed ' + tag,
      language: 'en',
      targetMinutes: null,
      note: 'Long form with maps',
      expectedRevision: 1,
    });
    assert.equal(saved.saved, true);
    assert.equal(saved.brief.revision, 2);
    assert.equal(saved.brief.title, 'Brief 131 renamed ' + tag);
    assert.equal(saved.brief.targetMinutes, null);
    saved = await saveProjectBrief(conn, project.id, {
      title: 'Brief 131 renamed ' + tag,
      language: 'en',
      targetMinutes: null,
      note: 'Long form with maps',
      expectedRevision: 2,
    });
    assert.equal(saved.saved, false);
    assert.equal(saved.brief.revision, 2);

    // 4. A change on an old revision is refused.
    await assert.rejects(
      saveProjectBrief(conn, project.id, {
        title: 'Other tab',
        language: 'fr',
        targetMinutes: 5,
        note: null,
        expectedRevision: 1,
      }),
      (e: unknown) => e instanceof BriefConflict && e.currentRevision === 2,
    );

    // 5. Append-only, audited.
    await assert.rejects(
      conn.pool.query(`UPDATE project_briefs SET note = 'x' WHERE project_id = $1`, [project.id]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(`DELETE FROM project_briefs WHERE project_id = $1`, [project.id]),
      /append-only/,
    );
    const audit = await conn.pool.query<{ details: { revision: number; fields: string[] } }>(
      `SELECT details FROM audit_events WHERE project_id = $1 AND event_type = 'project.brief_changed'`,
      [project.id],
    );
    assert.deepEqual(
      audit.rows.map((r) => r.details),
      [{ revision: 2, fields: ['title', 'language', 'targetMinutes'] }],
    );

    // 6. Locked from review on.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    brief = await getProjectBrief(conn, project.id);
    assert.equal(brief.locked, true);
    await assert.rejects(
      saveProjectBrief(conn, project.id, {
        title: 'Late change',
        language: 'en',
        targetMinutes: null,
        note: null,
        expectedRevision: 2,
      }),
      BriefLocked,
    );
  } finally {
    await conn.pool.end();
  }
});
