import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyScriptEdit } from '@bluedotatlas/core/script-editor';
import { parseAssetLicenseInput } from '@bluedotatlas/core/media-assets';
import type { ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import {
  buildScenePlan,
  createMediaAsset,
  createProject,
  decideProjectMedia,
  getSavedScenePlans,
  migrateDatabase,
  openDatabase,
  ProjectMediaLocked,
  recordAssetLicense,
  recordProjectMediaRights,
  recordScenePlan,
  recordSceneSelection,
  recordScriptApproval,
  saveScriptVersion,
  ScenePlanStale,
  SceneSearchNotReady,
  transitionProjectStatus,
  updateMediaAsset,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const example = JSON.parse(
  readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url), 'utf8'),
) as ScriptDocumentV1;
const SNAP_HASH = 'c'.repeat(64);
const narration = (takeId: string) => ({
  takeId,
  timingHash: 'd'.repeat(64),
  durationSeconds: 14.2,
  segments: [
    { segmentId: 'g-hook-1', start: 0.4, end: 6.1 },
    { segmentId: 'g-science-1', start: 6.5, end: 13.8 },
  ],
});

test('135: scene plan from approved script, selection and rights; append-only versions', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const { project } = await createProject(conn, { title: 'Scene plan 135 ' + tag });
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), SNAP_HASH],
    );
    await assert.rejects(buildScenePlan(conn, project.id, null), SceneSearchNotReady);

    let doc: ScriptDocumentV1 = {
      ...structuredClone(example),
      projectId: project.id,
      basedOn: { snapshotVersion: 1, snapshotHash: SNAP_HASH },
    };
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: null,
      origin: 'manual',
    });
    await assert.rejects(buildScenePlan(conn, project.id, null), SceneSearchNotReady);
    for (const s of doc.sections)
      doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: s.id });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 1,
      origin: 'edited',
    });
    await recordScriptApproval(conn, project.id, {
      scriptVersion: 2,
      decision: 'approved',
      blockers: [],
    });

    // Without narration timing nothing is ready; the diagram scene is a generated animation.
    let plan = await buildScenePlan(conn, project.id, null);
    assert.equal(plan.ready, false);
    assert.equal(plan.scriptVersion, 2);
    const science = plan.scenes.find((s) => s.segmentId === 'g-science-1')!;
    assert.equal(science.medium?.type, 'animation');
    assert.deepEqual(science.sources, ['claim-example-2']);

    // With timing, the footage scene still needs a cleared medium.
    const takeId = randomUUID();
    plan = await buildScenePlan(conn, project.id, narration(takeId));
    const hook = plan.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.deepEqual(hook.gaps, ['no_medium']);
    assert.deepEqual([hook.start, hook.end], [0.4, 6.1]);

    const asset = await createMediaAsset(conn, {
      provider: 't135_' + tag,
      providerAssetId: tag + '-a',
      kind: 'video',
      title: 'Storm satellite loop',
      originUrl: 'https://example.invalid/a',
      creator: 'Synthetic',
      mimeType: 'video/mp4',
      fileSha256: null,
      sizeBytes: null,
      durationMs: 12_000,
      width: 1920,
      height: 1080,
    });
    await decideProjectMedia(conn, project.id, {
      assetIds: [asset.id],
      decision: 'approved',
      note: null,
    });
    await recordSceneSelection(conn, project.id, {
      segmentId: 'g-hook-1',
      assigned: [asset.id],
      rejected: [],
      favorites: [],
      confirmed: true,
      expectedVersion: 0,
    });
    plan = await buildScenePlan(conn, project.id, narration(takeId));
    assert.deepEqual(plan.scenes.find((s) => s.segmentId === 'g-hook-1')!.gaps, [
      'rights_not_cleared',
    ]);
    await updateMediaAsset(conn, asset.id, { fileSha256: 'e'.repeat(64) });
    await recordAssetLicense(
      conn,
      asset.id,
      parseAssetLicenseInput({
        status: 'cleared',
        licenseKind: 'cc_by',
        licenseName: 'Creative Commons Attribution',
        licenseVersion: '4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
        attributionRequired: true,
        attribution: 'Synthetic 135 / CC BY 4.0',
        usageContexts: ['internal_preview', 'film'],
        checkedAt: '2026-12-16T10:00:00Z',
        reason: 'Synthetic 135: license page checked, credit recorded.',
      }),
    );
    await recordProjectMediaRights(conn, project.id, asset.id, {
      status: 'approved',
      reason: 'Synthetic clearance for the 135 check.',
    });
    plan = await buildScenePlan(conn, project.id, narration(takeId));
    assert.equal(plan.ready, true, JSON.stringify(plan.scenes.map((s) => s.gaps)));
    assert.deepEqual(plan.scenes.find((s) => s.segmentId === 'g-hook-1')!.medium, {
      type: 'media',
      assetIds: [asset.id],
    });

    // Saving appends a version; the same plan again creates none.
    const first = await recordScenePlan(conn, project.id, plan);
    assert.equal(first.created, true);
    assert.equal(first.latest?.version, 1);
    assert.equal(first.latest?.ready, true);
    const again = await recordScenePlan(conn, project.id, plan);
    assert.equal(again.created, false);
    assert.equal(again.versions.length, 1);
    const unready = await buildScenePlan(conn, project.id, null);
    const second = await recordScenePlan(conn, project.id, unready);
    assert.deepEqual(
      second.versions.map((v) => [v.version, v.ready]),
      [
        [2, false],
        [1, true],
      ],
    );
    const audit = await conn.pool.query(
      "SELECT count(*)::integer AS n FROM audit_events WHERE project_id = $1::uuid AND event_type = 'project.scene_plan'",
      [project.id],
    );
    assert.equal(audit.rows[0].n, 2);

    // A plan for an older script version is refused.
    await assert.rejects(
      recordScenePlan(conn, project.id, { ...plan, scriptVersion: 1 }),
      ScenePlanStale,
    );

    // Append-only and bounded.
    await assert.rejects(
      conn.pool.query('UPDATE scene_plans SET ready = false WHERE project_id = $1::uuid', [
        project.id,
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM scene_plans WHERE project_id = $1::uuid', [project.id]),
      /append-only/,
    );

    // Locked projects keep their plan.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    await assert.rejects(recordScenePlan(conn, project.id, plan), ProjectMediaLocked);
    assert.equal((await getSavedScenePlans(conn, project.id)).locked, true);
  } finally {
    await conn.pool.end();
  }
});
