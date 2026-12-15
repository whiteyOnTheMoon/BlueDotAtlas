import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyScriptEdit } from '@bluedotatlas/core/script-editor';
import type { ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import {
  CoverageSceneUnknown,
  createMediaAsset,
  createProject,
  decideProjectMedia,
  getMediaSelection,
  migrateDatabase,
  openDatabase,
  ProjectMediaLocked,
  recordProjectMediaRights,
  recordSceneSelection,
  recordScriptApproval,
  runAutoPreselection,
  saveScriptVersion,
  SceneSearchNotReady,
  SelectionAssetInvalid,
  SelectionConflict,
  transitionProjectStatus,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const example = JSON.parse(
  readFileSync(new URL('../../../docs/editorial/script.v1.example.json', import.meta.url), 'utf8'),
) as ScriptDocumentV1;
const SNAP_HASH = 'b'.repeat(64);

test('110: preselection never overrides a deliberate selection; versions, conflicts, lock', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const { project } = await createProject(conn, { title: 'Selection 110 ' + tag });
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), SNAP_HASH],
    );
    const none = await getMediaSelection(conn, project.id);
    assert.equal(none.available, false);
    await assert.rejects(runAutoPreselection(conn, project.id), SceneSearchNotReady);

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

    const asset = (n: string, kind: 'video' | 'image', title: string, extra = {}) =>
      createMediaAsset(conn, {
        provider: 't110_' + tag,
        providerAssetId: tag + '-' + n,
        kind,
        title,
        originUrl: 'https://example.invalid/' + n,
        creator: 'Synthetic',
        mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
        fileSha256: null,
        sizeBytes: null,
        durationMs: kind === 'video' ? 12_000 : null,
        width: 1920,
        height: 1080,
        ...extra,
      });
    const a = await asset('a', 'video', 'Storm rapid intensification satellite loop');
    const b = await asset('b', 'video', 'Satellite storm intensification clip', {
      width: 1280,
      height: 720,
      durationMs: 4000,
    });
    const c = await asset('c', 'image', 'Harbour at sunset');
    const outside = await asset('x', 'video', 'Storm satellite not in the project');
    await decideProjectMedia(conn, project.id, {
      assetIds: [a.id, b.id, c.id],
      decision: 'approved',
      note: null,
    });

    // 1. Ranked options and the first preselection (version 1).
    let sel = await getMediaSelection(conn, project.id);
    assert.equal(sel.available, true);
    assert.equal(sel.run, null);
    let hook = sel.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.deepEqual(
      hook.options.map((o) => o.assetId),
      [a.id, b.id, c.id],
    );
    assert.equal(
      sel.scenes.some((s) => s.segmentId === 'g-science-1'),
      false,
    );
    let run = await runAutoPreselection(conn, project.id);
    assert.equal(run.created, true);
    hook = run.selection.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.deepEqual(hook.assigned, [a.id, b.id]);
    assert.equal(hook.source, 'auto');
    assert.equal(run.selection.run?.version, 1);
    // Nothing changed: no new version.
    run = await runAutoPreselection(conn, project.id);
    assert.equal(run.created, false);
    assert.equal(run.selection.run?.version, 1);

    // 2. The editor rejects b, makes c a favourite and confirms [a, c] (version 2).
    sel = await recordSceneSelection(conn, project.id, {
      segmentId: 'g-hook-1',
      assigned: [a.id, c.id],
      rejected: [b.id],
      favorites: [c.id],
      confirmed: true,
      expectedVersion: 1,
    });
    hook = sel.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.deepEqual([hook.assigned, hook.confirmed, hook.source], [[a.id, c.id], true, 'manual']);
    assert.equal(hook.options[0]!.assetId, c.id, 'favourite first');

    // 3. A new, better clip arrives: the preselection leaves the confirmed scene alone.
    const d = await asset('d', 'video', 'Storm rapid intensification satellite loop HD');
    await decideProjectMedia(conn, project.id, {
      assetIds: [d.id],
      decision: 'approved',
      note: null,
    });
    run = await runAutoPreselection(conn, project.id);
    assert.equal(run.created, false, 'nothing to change: the only scene is confirmed');
    hook = run.selection.scenes.find((s) => s.segmentId === 'g-hook-1')!;
    assert.deepEqual(hook.assigned, [a.id, c.id]);

    // 4. Unconfirmed but hand-made: still not overridden.
    sel = await recordSceneSelection(conn, project.id, {
      segmentId: 'g-hook-1',
      assigned: [c.id],
      rejected: [b.id],
      favorites: [c.id],
      confirmed: false,
      expectedVersion: 2,
    });
    run = await runAutoPreselection(conn, project.id);
    assert.equal(run.created, false);
    assert.deepEqual(run.selection.scenes.find((s) => s.segmentId === 'g-hook-1')!.assigned, [
      c.id,
    ]);

    // 5. Conflicts and invalid input.
    await assert.rejects(
      recordSceneSelection(conn, project.id, {
        segmentId: 'g-hook-1',
        assigned: [a.id],
        rejected: [],
        favorites: [],
        confirmed: true,
        expectedVersion: 2,
      }),
      (e: unknown) => e instanceof SelectionConflict && e.currentVersion === 3,
    );
    const change = (extra: object) =>
      recordSceneSelection(conn, project.id, {
        segmentId: 'g-hook-1',
        assigned: [],
        rejected: [],
        favorites: [],
        confirmed: false,
        expectedVersion: 3,
        ...extra,
      });
    await assert.rejects(change({ assigned: [outside.id] }), SelectionAssetInvalid);
    await assert.rejects(change({ segmentId: 'g-science-1' }), CoverageSceneUnknown);
    await recordProjectMediaRights(conn, project.id, d.id, {
      status: 'blocked',
      reason: 'Synthetic block for the 110 check.',
    });
    await assert.rejects(change({ assigned: [d.id] }), /blocked/);

    // 6. Versions are readable; append-only; audited; stale after a script change.
    const v1 = await getMediaSelection(conn, project.id, 1);
    assert.deepEqual(v1.scenes.find((s) => s.segmentId === 'g-hook-1')!.assigned, [a.id, b.id]);
    assert.deepEqual(
      (await getMediaSelection(conn, project.id)).versions.map((v) => [v.version, v.origin]),
      [
        [3, 'manual'],
        [2, 'manual'],
        [1, 'auto'],
      ],
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM media_selection_versions WHERE project_id = $1', [project.id]),
      /append-only/,
    );
    const audit = await conn.pool.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM audit_events
       WHERE project_id = $1 AND event_type = 'project.media_selection'`,
      [project.id],
    );
    assert.equal(audit.rows[0]!.n, 3);
    doc = applyScriptEdit(doc, { op: 'reopen_section', sectionId: 's-science' });
    doc = applyScriptEdit(doc, {
      op: 'edit_segment',
      segmentId: 'g-science-1',
      text: 'Warm ocean water evaporates, the moist air rises and condenses, and that releases heat.',
    });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 2,
      origin: 'edited',
    });
    doc = applyScriptEdit(doc, { op: 'approve_section', sectionId: 's-science' });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 3,
      origin: 'edited',
    });
    await recordScriptApproval(conn, project.id, {
      scriptVersion: 4,
      decision: 'approved',
      blockers: [],
    });
    assert.equal((await getMediaSelection(conn, project.id)).stale, true);
    run = await runAutoPreselection(conn, project.id);
    assert.equal(run.created, true, 'rebinds to the new script version');
    assert.equal(run.selection.stale, false);
    assert.deepEqual(
      run.selection.scenes.find((s) => s.segmentId === 'g-hook-1')!.assigned,
      [c.id],
      'the hand-made scene survives the new script version',
    );

    // 7. Locked in review.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    await assert.rejects(runAutoPreselection(conn, project.id), ProjectMediaLocked);
    await assert.rejects(change({ expectedVersion: 4 }), ProjectMediaLocked);
  } finally {
    await conn.pool.end();
  }
});
