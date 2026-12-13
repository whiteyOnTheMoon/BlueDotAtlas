import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import {
  auditEvents,
  changeWizardStep,
  createProject,
  migrateDatabase,
  openDatabase,
  readWizard,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('071 versions: submit and checkpoint keep notes; reload shows the last saved state', async () => {
  let conn = openDatabase();
  await migrateDatabase(conn);
  const created = await createProject(conn, { title: 'Autosave 071' });
  const id = created.project.id;
  try {
    const fresh = await readWizard(conn, id);
    assert.deepEqual(fresh.steps[4]?.versions, []);

    await changeWizardStep(conn, id, 5, { expectedRevision: 0, notes: 'Script draft A' });
    // Nothing to keep yet without notes in another step.
    await assert.rejects(
      changeWizardStep(conn, id, 4, { expectedRevision: 0, action: 'checkpoint' }),
    );

    const checkpoint = await changeWizardStep(conn, id, 5, {
      expectedRevision: 1,
      action: 'checkpoint',
    });
    assert.equal(checkpoint.editRevision, 2);
    assert.equal(checkpoint.reviewState, 'draft', 'a version is no review request');
    assert.deepEqual(
      checkpoint.versions.map((v) => [v.revision, v.reason, v.notes]),
      [[2, 'checkpoint', 'Script draft A']],
    );
    // Same notes again: idempotent, no new revision.
    const again = await changeWizardStep(conn, id, 5, {
      expectedRevision: 2,
      action: 'checkpoint',
    });
    assert.equal(again.editRevision, 2);
    assert.equal(again.versions.length, 1);
    // Stale revision still conflicts.
    await assert.rejects(
      changeWizardStep(conn, id, 5, { expectedRevision: 1, action: 'checkpoint' }),
      /cannot be modified|conflict/i,
    );

    await changeWizardStep(conn, id, 5, { expectedRevision: 2, notes: 'Script draft B' });
    const submitted = await changeWizardStep(conn, id, 5, {
      expectedRevision: 3,
      action: 'submit',
    });
    assert.equal(submitted.reviewState, 'submitted');
    assert.deepEqual(
      submitted.versions.map((v) => [v.revision, v.reason, v.notes]),
      [
        [4, 'submitted', 'Script draft B'],
        [2, 'checkpoint', 'Script draft A'],
      ],
      'newest first',
    );
    // Editing after submission returns to draft but keeps the submitted version.
    await changeWizardStep(conn, id, 5, { expectedRevision: 4, notes: 'Script draft C' });
  } finally {
    await conn.pool.end();
  }

  // "Reload": a new connection reads exactly the last saved state.
  conn = openDatabase();
  try {
    const reloaded = await readWizard(conn, id);
    const step = reloaded.steps[4];
    assert.equal(step?.notes, 'Script draft C');
    assert.equal(step?.editRevision, 5);
    assert.equal(step?.reviewState, 'draft');
    assert.equal(step?.versions.length, 2);
    const audit = await conn.db.select().from(auditEvents).where(eq(auditEvents.projectId, id));
    assert.ok(audit.some((e) => e.eventType === 'step.version_saved'));
    assert.doesNotMatch(JSON.stringify(audit), /Script draft/, 'audit holds no notes');
  } finally {
    await conn.pool.end();
  }
});
