import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBlockers } from '@bluedotatlas/core';
import {
  approvals,
  artifacts,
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

test('070 wizard readiness: approvals and media rights of the current version only, no secrets', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const created = await createProject(conn, { title: 'Gating 070' });
    const empty = await readWizard(conn, created.project.id);
    assert.deepEqual(empty.readiness, {
      approvals: [],
      artifacts: { unreviewed: 0, blocked: 0 },
      projectMedia: { pending: 0, blocked: 0 },
      mediaCoverage: { gaps: 0 },
    });

    const vid = created.version.id;
    await conn.db.insert(artifacts).values([
      { projectVersionId: vid, kind: 'footage', sourceUri: 'https://svs.gsfc.nasa.gov/5683' },
      { projectVersionId: vid, kind: 'image', sourceUri: 'https://example.invalid/a' },
      {
        projectVersionId: vid,
        kind: 'image',
        sourceUri: 'https://example.invalid/b',
        rightsStatus: 'rejected',
      },
      {
        projectVersionId: vid,
        kind: 'footage',
        sourceUri: 'https://example.invalid/c',
        rightsStatus: 'cleared',
      },
      {
        projectVersionId: vid,
        kind: 'audio',
        sourceUri: 'https://example.invalid/d',
        deletedAt: new Date(),
      },
    ]);
    await conn.db.insert(approvals).values([
      { projectVersionId: vid, scope: 'script', status: 'approved', decidedAt: new Date() },
      { projectVersionId: vid, scope: 'rights', status: 'pending', decisionNote: 'secret note' },
    ]);
    await changeWizardStep(conn, created.project.id, 2, {
      expectedRevision: 0,
      notes: 'https://www.noaa.gov/news',
    });

    const wizard = await readWizard(conn, created.project.id);
    assert.deepEqual(wizard.readiness.artifacts, { unreviewed: 2, blocked: 1 });
    assert.deepEqual(
      [...wizard.readiness.approvals].sort((a, b) => a.scope.localeCompare(b.scope)),
      [
        { scope: 'rights', status: 'pending' },
        { scope: 'script', status: 'approved' },
      ],
    );
    assert.ok(!JSON.stringify(wizard).includes('secret note'), 'no decision notes');
    assert.ok(!JSON.stringify(wizard).includes('example.invalid'), 'no source URIs');

    const reasons = renderBlockers({
      projectStatus: wizard.project.status,
      steps: wizard.steps,
      approvals: wizard.readiness.approvals,
      artifacts: wizard.readiness.artifacts,
    });
    const codes = reasons.map((r) => r.code);
    assert.equal(codes.filter((c) => c === 'input_missing').length, 6, 'step 2 has its link');
    assert.ok(codes.includes('media_blocked') && codes.includes('media_unreviewed'));
    assert.ok(!codes.includes('script_approval_missing'));
    assert.ok(
      codes.includes('rights_approval_missing') && codes.includes('render_approval_missing'),
    );
  } finally {
    await conn.pool.end();
  }
});
