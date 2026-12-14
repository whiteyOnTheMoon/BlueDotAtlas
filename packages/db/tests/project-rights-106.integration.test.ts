import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { parseAssetLicenseInput } from '@bluedotatlas/core/media-assets';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  listProjectMediaRights,
  migrateDatabase,
  openDatabase,
  ProjectMediaLocked,
  ProjectMediaNotApproved,
  projectMediaRightsHistory,
  ProjectRightsNotApprovable,
  readWizard,
  recordAssetLicense,
  recordProjectMediaRights,
  renderableProjectMedia,
  transitionProjectStatus,
  updateMediaAsset,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const sha = (c: string) => c.repeat(64);
const cleared = (attribution: string) =>
  parseAssetLicenseInput({
    status: 'cleared',
    licenseKind: 'cc_by',
    licenseName: 'Creative Commons Attribution',
    licenseVersion: '4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attributionRequired: true,
    attribution,
    usageContexts: ['internal_preview', 'film'],
    checkedAt: '2026-12-13T10:00:00Z',
    reason: 'Synthetic 106: license page checked, credit recorded.',
  });

test('106: project rights are fail-closed, snapshotted, append-only and stop the render', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  const prov = 't106_' + tag;
  try {
    const asset = (n: string) =>
      createMediaAsset(conn, {
        provider: prov,
        providerAssetId: tag + '-' + n,
        kind: 'image',
        title: `Rights ${n} ${tag}`,
        originUrl: 'https://example.invalid/' + n,
        creator: 'Synthetic',
        mimeType: 'image/jpeg',
        fileSha256: null,
        sizeBytes: null,
        durationMs: null,
        width: 1920,
        height: 1080,
      });
    const a = await asset('a');
    const b = await asset('b');
    const { project } = await createProject(conn, { title: 'Rights 106 ' + tag });
    const { project: other } = await createProject(conn, { title: 'Other 106 ' + tag });
    const R = { status: 'approved' as const, reason: 'Checked for this film.' };

    // Not approved for the project (104): no rights decision is possible.
    await assert.rejects(
      recordProjectMediaRights(conn, project.id, a.id, R),
      ProjectMediaNotApproved,
    );
    await decideProjectMedia(conn, project.id, {
      assetIds: [a.id, b.id],
      decision: 'approved',
      note: null,
    });

    // Unreviewed rights: pending; approving is refused (fail-closed).
    let list = await listProjectMediaRights(conn, project.id);
    assert.equal(list.items.length, 2);
    assert.deepEqual(list.summary, { approved: 0, pending: 2, blocked: 0 });
    const ia = list.items.find((i) => i.asset.id === a.id)!;
    assert.deepEqual(ia.effective.reasons, ['rights_unreviewed', 'confirmation_missing']);
    assert.equal(ia.effective.approvable, false);
    await assert.rejects(
      recordProjectMediaRights(conn, project.id, a.id, R),
      ProjectRightsNotApprovable,
    );
    let wizard = await readWizard(conn, project.id);
    assert.deepEqual(wizard.readiness.projectMedia, { pending: 2, blocked: 0 });
    let render = await renderableProjectMedia(conn, project.id);
    assert.equal(render.usable.length, 0);
    assert.equal(render.excluded.length, 2);

    // Cleared rights on file A: still pending until the project confirms it.
    await updateMediaAsset(conn, a.id, { fileSha256: sha('a') });
    await recordAssetLicense(conn, a.id, cleared('Synthetic A / CC BY 4.0'));
    list = await listProjectMediaRights(conn, project.id);
    assert.deepEqual(list.items.find((i) => i.asset.id === a.id)!.effective.reasons, [
      'confirmation_missing',
    ]);
    const approved = await recordProjectMediaRights(conn, project.id, a.id, R);
    assert.equal(approved.effective.status, 'approved');
    assert.equal(approved.effective.credit, 'Synthetic A / CC BY 4.0');
    assert.equal(approved.latest?.revision, 1);
    assert.equal(approved.latest?.fileSha256, sha('a'));
    assert.equal(approved.latest?.creditRequired, true);
    assert.equal(
      (approved.latest?.snapshot as { license: { licenseName: string } }).license.licenseName,
      'Creative Commons Attribution',
    );

    // B is blocked for this project: a render blocker of its own.
    await recordProjectMediaRights(conn, project.id, b.id, {
      status: 'blocked',
      reason: 'Does not fit the story.',
    });
    wizard = await readWizard(conn, project.id);
    assert.deepEqual(wizard.readiness.projectMedia, { pending: 0, blocked: 1 });
    render = await renderableProjectMedia(conn, project.id);
    assert.deepEqual(render.usable, [{ assetId: a.id, credit: 'Synthetic A / CC BY 4.0' }]);
    assert.deepEqual(render.excluded, [
      { assetId: b.id, status: 'blocked', reasons: ['rights_unreviewed', 'confirmed_blocked'] },
    ]);

    // Another project is independent.
    assert.equal((await listProjectMediaRights(conn, other.id)).items.length, 0);

    // A new license revision invalidates the confirmation (pending again).
    await recordAssetLicense(conn, a.id, cleared('Synthetic A (new credit) / CC BY 4.0'));
    list = await listProjectMediaRights(conn, project.id);
    const changed = list.items.find((i) => i.asset.id === a.id)!;
    assert.equal(changed.effective.status, 'pending');
    assert.deepEqual(changed.effective.reasons, ['license_changed']);
    assert.equal(changed.effective.credit, null);
    const again = await recordProjectMediaRights(conn, project.id, a.id, R);
    assert.equal(again.latest?.revision, 2);
    assert.equal(again.effective.credit, 'Synthetic A (new credit) / CC BY 4.0');

    // History: newest first, both revisions kept.
    const history = await projectMediaRightsHistory(conn, project.id, a.id);
    assert.deepEqual(
      history.history.map((h) => h.revision),
      [2, 1],
    );

    // Append-only at the database level; approved needs license, sha and credit.
    await assert.rejects(
      conn.pool.query(`UPDATE project_media_rights SET reason = 'x' WHERE project_id = $1`, [
        project.id,
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(`DELETE FROM project_media_rights WHERE project_id = $1`, [project.id]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO project_media_rights (project_id, asset_id, revision, status, reason,
           snapshot, reviewer) VALUES ($1, $2, 9, 'approved', 'no basis', '{}', 'admin')`,
        [project.id, b.id],
      ),
      /project_media_rights_approved/,
    );

    // Audit trail.
    const audit = await conn.pool.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM audit_events
       WHERE project_id = $1 AND event_type = 'project.media_rights'`,
      [project.id],
    );
    assert.equal(audit.rows[0]!.n, 3);

    // Locked while in review.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    await assert.rejects(
      recordProjectMediaRights(conn, project.id, b.id, {
        status: 'pending',
        reason: 'Try later.',
      }),
      ProjectMediaLocked,
    );
    assert.equal((await listProjectMediaRights(conn, project.id)).locked, true);
  } finally {
    await conn.pool.end();
  }
});
