import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applyScriptEdit } from '@bluedotatlas/core/script-editor';
import type { ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import {
  createProject,
  getScriptVersion,
  migrateDatabase,
  openDatabase,
  recordScriptApproval,
  recordScriptDependency,
  saveScriptVersion,
  ScriptApprovalInvalid,
  ScriptApprovalNotReady,
  scriptApprovalState,
  ScriptVersionConflict,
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

test('120: script approval binds a version; voice made from it becomes "recheck" after an edit', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Script approval 120 ' + Date.now() });
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), SNAP_HASH],
    );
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

    await assert.rejects(
      recordScriptDependency(conn, project.id, {
        kind: 'voice',
        refId: 'take-1',
        scriptVersion: 2,
      }),
      ScriptApprovalNotReady,
    );
    await assert.rejects(
      recordScriptApproval(conn, project.id, {
        scriptVersion: 1,
        decision: 'approved',
        blockers: [],
      }),
      ScriptVersionConflict,
    );
    await assert.rejects(
      recordScriptApproval(conn, project.id, {
        scriptVersion: 2,
        decision: 'approved',
        blockers: ['1 open fact-check issue(s)'],
      }),
      ScriptApprovalNotReady,
    );
    const approved = await recordScriptApproval(conn, project.id, {
      scriptVersion: 2,
      decision: 'approved',
      blockers: [],
    });
    assert.equal(approved.approval?.approved, true);
    const first = doc.sections[0]!;
    await assert.rejects(
      recordScriptDependency(conn, project.id, {
        kind: 'voice',
        refId: 'take-1',
        scriptVersion: 2,
        sectionIds: ['nope'],
      }),
      ScriptApprovalInvalid,
    );
    let state = await recordScriptDependency(conn, project.id, {
      kind: 'voice',
      refId: 'take-1',
      scriptVersion: 2,
      sectionIds: [first.id],
    });
    await recordScriptDependency(conn, project.id, {
      kind: 'render',
      refId: 'r-1',
      scriptVersion: 2,
    });
    state = await scriptApprovalState(conn, project.id);
    assert.deepEqual(
      state.dependencies.map((d) => d.status),
      ['current', 'current'],
    );

    // Edit the text the voice was made from: a new version, no approval, voice must recheck.
    const edited = applyScriptEdit(doc, {
      op: 'edit_segment',
      segmentId: first.segments[0]!.id,
      text: 'A different opening sentence.',
    });
    await saveScriptVersion(conn, project.id, {
      document: edited,
      parentVersion: 2,
      origin: 'edited',
    });
    state = await scriptApprovalState(conn, project.id);
    assert.equal(state.approval?.approved, false);
    assert.equal(state.approval?.staleSince, 2);
    assert.deepEqual(
      state.dependencies.map((d) => d.status),
      ['recheck', 'recheck'],
    );
    assert.match(state.dependencies[0]!.reasons.join(), /narration text changed/);

    // Re-approving the new text does not make the old audio current.
    const reapproved = applyScriptEdit(edited, { op: 'approve_section', sectionId: first.id });
    await saveScriptVersion(conn, project.id, {
      document: reapproved,
      parentVersion: 3,
      origin: 'edited',
    });
    await recordScriptApproval(conn, project.id, {
      scriptVersion: 4,
      decision: 'approved',
      blockers: [],
    });
    state = await scriptApprovalState(conn, project.id);
    assert.equal(state.approval?.approved, true);
    assert.equal(state.dependencies[0]!.status, 'recheck');
    assert.equal((await getScriptVersion(conn, project.id))?.version, 4);

    await assert.rejects(
      recordScriptApproval(conn, project.id, {
        scriptVersion: 4,
        decision: 'revoked',
        blockers: [],
        note: 'no',
      }),
      ScriptApprovalInvalid,
    );
    await recordScriptApproval(conn, project.id, {
      scriptVersion: 4,
      decision: 'revoked',
      blockers: [],
      note: 'Hook needs another pass.',
    });
    assert.equal((await scriptApprovalState(conn, project.id)).approval?.approved, false);
    const audit = await conn.pool.query(
      `SELECT count(*)::int AS n FROM audit_events WHERE target_id = $1::uuid AND event_type IN ('project.script_approval', 'project.script_dependency')`,
      [project.id],
    );
    assert.equal(audit.rows[0].n, 5);
    await assert.rejects(
      conn.pool.query('UPDATE script_approvals SET note = $1 WHERE project_id = $2::uuid', [
        'x',
        project.id,
      ]),
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM script_dependencies WHERE project_id = $1::uuid', [project.id]),
    );
  } finally {
    await conn.pool.end();
  }
});
