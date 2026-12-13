import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { editSegmentText, type ScriptDocumentV1 } from '@bluedotatlas/core/script-model';
import {
  createProject,
  getScriptVersion,
  listScriptVersions,
  migrateDatabase,
  openDatabase,
  saveScriptVersion,
  ScriptInvalid,
  ScriptSnapshotMismatch,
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
const SNAP_HASH = 'a'.repeat(64);

test('112: script versions are validated, bound to a snapshot and append-only', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Script 112 ' + Date.now() });
    // A synthetic frozen snapshot (095) the script is based on.
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), SNAP_HASH],
    );
    const doc: ScriptDocumentV1 = {
      ...structuredClone(example),
      projectId: project.id,
      basedOn: { snapshotVersion: 1, snapshotHash: SNAP_HASH },
    };

    assert.equal(await getScriptVersion(conn, project.id), null);
    await assert.rejects(
      saveScriptVersion(conn, project.id, {
        document: { ...doc, basedOn: { snapshotVersion: 1, snapshotHash: 'b'.repeat(64) } },
        parentVersion: null,
        origin: 'manual',
      }),
      ScriptSnapshotMismatch,
    );
    await assert.rejects(
      saveScriptVersion(conn, project.id, {
        document: { ...doc, sections: [] },
        parentVersion: null,
        origin: 'manual',
      }),
      ScriptInvalid,
    );

    const v1 = await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: null,
      origin: 'manual',
      note: 'first draft',
    });
    assert.equal(v1.created, true);
    assert.equal(v1.version.version, 1);
    assert.equal(v1.version.seconds, 14.3);

    // Same content: no new version.
    const same = await saveScriptVersion(conn, project.id, {
      document: doc,
      parentVersion: 1,
      origin: 'manual',
    });
    assert.equal(same.created, false);

    const edited = editSegmentText(
      v1.version.document,
      'g-hook-1',
      'The storm grew stronger overnight.',
    );
    const v2 = await saveScriptVersion(conn, project.id, {
      document: edited,
      parentVersion: 1,
      origin: 'edited',
    });
    assert.equal(v2.version.version, 2);
    assert.equal(v2.version.parentVersion, 1);
    assert.equal(
      v2.version.document.sections[1]!.segments[0]!.text,
      doc.sections[1]!.segments[0]!.text,
    );

    // Lost update: a save based on version 1 after version 2 exists is refused.
    await assert.rejects(
      saveScriptVersion(conn, project.id, { document: doc, parentVersion: 1, origin: 'edited' }),
      (e: unknown) => e instanceof ScriptVersionConflict && e.latestVersion === 2,
    );

    const versions = await listScriptVersions(conn, project.id);
    assert.deepEqual(
      versions.map((v) => v.version),
      [2, 1],
    );
    assert.equal(
      (await getScriptVersion(conn, project.id, 1))!.document.sections[0]!.segments[0]!.text,
      doc.sections[0]!.segments[0]!.text,
    );

    await assert.rejects(
      conn.pool.query('UPDATE script_versions SET note = $2 WHERE project_id = $1::uuid', [
        project.id,
        'x',
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM script_versions WHERE project_id = $1::uuid', [project.id]),
      /append-only/,
    );
  } finally {
    await conn.pool.end();
  }
});
