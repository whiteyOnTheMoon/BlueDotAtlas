import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyScriptEdit } from '@bluedotatlas/core/script-editor';
import type { ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import {
  createProject,
  getProjectLifecycle,
  LifecycleConflict,
  LifecycleTransitionRefused,
  migrateDatabase,
  moveProjectLifecycle,
  openDatabase,
  recordScriptApproval,
  saveScriptVersion,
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

const refused = (codes: string[]) => (error: unknown) => {
  assert.ok(error instanceof LifecycleTransitionRefused);
  assert.deepEqual(
    error.blockers.map((b) => b.code),
    codes,
  );
  return true;
};

test('130: the server enforces the lifecycle; moves are append-only, audited and lock-aware', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const { project } = await createProject(conn, { title: 'Lifecycle 130 ' + tag });
    let life = await getProjectLifecycle(conn, project.id);
    assert.equal(life.stage, 'created');
    assert.equal(life.projectStatus, 'draft');
    assert.deepEqual(life.history, []);
    assert.equal(life.facts.topicSelected, false);
    assert.deepEqual(
      life.moves.map((m) => m.to + ':' + m.allowed),
      ['topic_selected:false', 'archived:true'],
    );

    // 1. No topic yet: refused with the reason.
    await assert.rejects(
      moveProjectLifecycle(conn, project.id, {
        to: 'topic_selected',
        expectedStage: 'created',
        reason: null,
      }),
      refused(['topic_missing']),
    );
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), SNAP_HASH],
    );
    life = await moveProjectLifecycle(conn, project.id, {
      to: 'topic_selected',
      expectedStage: 'created',
      reason: null,
    });
    assert.equal(life.stage, 'topic_selected');
    assert.equal(life.projectStatus, 'in_progress');

    // 2. Acceptance: "topic selected" → "published" is refused on the server.
    await assert.rejects(
      moveProjectLifecycle(conn, project.id, {
        to: 'published',
        expectedStage: 'topic_selected',
        reason: null,
      }),
      refused(['transition_not_allowed']),
    );
    await assert.rejects(
      moveProjectLifecycle(conn, project.id, {
        to: 'script_approved',
        expectedStage: 'topic_selected',
        reason: null,
      }),
      refused(['script_not_approved']),
    );

    // 3. An approved script opens the next stage; the voice is still missing.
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
    life = await moveProjectLifecycle(conn, project.id, {
      to: 'script_approved',
      expectedStage: 'topic_selected',
      reason: null,
    });
    assert.equal(life.stage, 'script_approved');
    assert.equal(life.health.status, 'ok');
    assert.deepEqual(
      life.moves.find((m) => m.to === 'voice_approved')?.blockers.map((b) => b.code),
      ['voice_not_approved'],
    );

    // 4. A parallel tab that still sees "topic selected" is refused instead of overwriting.
    await assert.rejects(
      moveProjectLifecycle(conn, project.id, {
        to: 'script_approved',
        expectedStage: 'topic_selected',
        reason: null,
      }),
      (e: unknown) => e instanceof LifecycleConflict && e.currentStage === 'script_approved',
    );

    // 5. The script changes: the stage is stale and names the stage that still holds.
    const section = doc.sections[0]!;
    doc = applyScriptEdit(doc, { op: 'reopen_section', sectionId: section.id });
    await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 2,
      origin: 'edited',
    });
    life = await getProjectLifecycle(conn, project.id);
    assert.equal(life.facts.scriptApproved, false);
    assert.equal(life.health.status, 'stale');
    assert.equal(life.health.suggestedBack, 'topic_selected');

    // 6. Back move: needs a reason, then returns to "topic selected".
    await assert.rejects(
      moveProjectLifecycle(conn, project.id, {
        to: 'topic_selected',
        expectedStage: 'script_approved',
        reason: 'short',
      }),
      refused(['reason_required']),
    );
    life = await moveProjectLifecycle(conn, project.id, {
      to: 'topic_selected',
      expectedStage: 'script_approved',
      reason: 'Script reopened to fix the hook',
    });
    assert.equal(life.stage, 'topic_selected');
    assert.equal(life.history[0]?.kind, 'back');
    assert.equal(life.history[0]?.reason, 'Script reopened to fix the hook');

    // 7. Archive: terminal, project status follows, nothing moves afterwards.
    life = await moveProjectLifecycle(conn, project.id, {
      to: 'archived',
      expectedStage: 'topic_selected',
      reason: 'Topic dropped by the editor',
    });
    assert.equal(life.stage, 'archived');
    assert.equal(life.projectStatus, 'archived');
    assert.deepEqual(life.moves, []);
    await assert.rejects(
      moveProjectLifecycle(conn, project.id, {
        to: 'topic_selected',
        expectedStage: 'archived',
        reason: 'Bring it back again please',
      }),
      refused(['transition_not_allowed']),
    );
    assert.deepEqual(
      life.history.map((e) => `${e.seq}:${e.from}>${e.to}:${e.kind}`),
      [
        '4:topic_selected>archived:archive',
        '3:script_approved>topic_selected:back',
        '2:topic_selected>script_approved:forward',
        '1:created>topic_selected:forward',
      ],
    );

    // 8. Append-only and audited.
    await assert.rejects(
      conn.pool.query(`UPDATE project_lifecycle_events SET reason = 'x' WHERE project_id = $1`, [
        project.id,
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(`DELETE FROM project_lifecycle_events WHERE project_id = $1`, [project.id]),
      /append-only/,
    );
    const audit = await conn.pool.query<{ details: { to: string; kind: string } }>(
      `SELECT details FROM audit_events WHERE project_id = $1 AND event_type = 'project.lifecycle_moved'
       ORDER BY created_at, id`,
      [project.id],
    );
    assert.equal(audit.rows.length, 4);
    assert.deepEqual(audit.rows.map((r) => r.details.to).sort(), [
      'archived',
      'script_approved',
      'topic_selected',
      'topic_selected',
    ]);
    const facts = await conn.pool.query<{ facts: { topicSelected: boolean } }>(
      `SELECT facts FROM project_lifecycle_events WHERE project_id = $1 AND seq = 1`,
      [project.id],
    );
    assert.equal(facts.rows[0]?.facts.topicSelected, true);
  } finally {
    await conn.pool.end();
  }
});
