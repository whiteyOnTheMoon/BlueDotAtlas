import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  createProject,
  createSource,
  deleteSource,
  getProjectSources,
  migrateDatabase,
  openDatabase,
  setSourceActive,
  sourceRevisions,
  updateSource,
} from '../src/index.js';
import { freezeRegister } from '../src/source-register-service.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('132: source configuration revisions, register frozen with the snapshot, later changes as differences', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const source = (name: string) =>
      createSource(conn, {
        name: `QA 132 ${name} ${tag}`,
        kind: 'rss',
        baseUrl: `https://feeds.example.org/qa-132/${tag}/${name}.xml`,
        fetchIntervalMinutes: 60,
        active: true,
        usageTerms: 'Synthetic QA source for the 132 register check.',
      });
    const a = await source('agency');
    const b = await source('science');

    // 1. Every configuration change is a revision; fetch status is not configuration.
    assert.deepEqual(
      (await sourceRevisions(conn, a.id)).map((r) => r.revision + ':' + r.change),
      ['1:created'],
    );
    await updateSource(conn, a.id, { fetchIntervalMinutes: 120 });
    await updateSource(conn, a.id, { fetchIntervalMinutes: 120 });
    await conn.pool.query(
      `UPDATE news_sources SET etag = 'W/"x"', failure_count = 2, last_error_code = 'timeout',
       last_success_at = now(), next_fetch_at = now() WHERE id = $1`,
      [a.id],
    );
    let revs = await sourceRevisions(conn, a.id);
    assert.deepEqual(
      revs.map((r) => r.revision + ':' + r.change),
      ['2:changed', '1:created'],
    );
    assert.equal(revs[0]?.config.fetchIntervalMinutes, 120);
    assert.equal(revs[0]?.config.baseUrl, `https://feeds.example.org/qa-132/${tag}/agency.xml`);
    // Raw SQL cannot skip the history either.
    await conn.pool.query(`UPDATE news_sources SET usage_terms = 'Changed by hand' WHERE id = $1`, [
      a.id,
    ]);
    revs = await sourceRevisions(conn, a.id);
    assert.equal(revs[0]?.revision, 3);

    // 2. A project without a snapshot: the live register, nothing frozen yet.
    const { project } = await createProject(conn, { title: 'Register 132 ' + tag });
    let state = await getProjectSources(conn, project.id);
    assert.equal(state.snapshotVersion, null);
    assert.equal(state.frozen, null);
    assert.equal(state.unrecorded, false);
    const mine = (list: { sourceId: string; revision: number }[]) =>
      list.filter((s) => s.sourceId === a.id || s.sourceId === b.id).map((s) => s.revision);
    assert.equal(mine(state.register.sources).length, 2);

    // 3. A snapshot freezes the register in the same transaction.
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), 'd'.repeat(64)],
    );
    state = await getProjectSources(conn, project.id);
    assert.equal(state.unrecorded, true, 'a snapshot without frozen register (before 132)');
    await conn.db.transaction((tx) => freezeRegister(tx, project.id, 1));
    state = await getProjectSources(conn, project.id);
    assert.equal(state.frozen?.snapshotVersion, 1);
    assert.equal(state.frozen?.hash, state.register.hash);
    assert.deepEqual(state.changes, []);
    assert.deepEqual(mine(state.frozen!.sources), mine(state.register.sources));

    // 4. Later register changes: the frozen state stays, the differences are listed.
    await setSourceActive(conn, b.id, false);
    await updateSource(conn, a.id, { name: `QA 132 agency renamed ${tag}` });
    const c = await source('extra');
    state = await getProjectSources(conn, project.id);
    assert.notEqual(state.frozen?.hash, state.register.hash);
    const ours = state.changes.filter((x) => [a.id, b.id, c.id].includes(x.sourceId));
    assert.deepEqual(
      ours.map((x) => x.kind + ':' + x.name + ':' + x.fromRevision + '>' + x.toRevision).sort(),
      [
        `added:QA 132 extra ${tag}:null>1`,
        `changed:QA 132 agency renamed ${tag}:3>4`,
        `removed:QA 132 science ${tag}:1>null`,
      ].sort(),
    );
    assert.ok(
      state.frozen!.sources.some((s) => s.sourceId === b.id),
      'frozen keeps the old source',
    );

    // 5. Delete is a revision too; both tables are append-only.
    await deleteSource(conn, c.id);
    assert.deepEqual(
      (await sourceRevisions(conn, c.id)).map((r) => r.revision + ':' + r.change),
      ['2:deleted', '1:created'],
    );
    await assert.rejects(
      conn.pool.query(`UPDATE news_source_revisions SET change = 'x' WHERE source_id = $1`, [a.id]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(`DELETE FROM topic_snapshot_sources WHERE project_id = $1`, [project.id]),
      /append-only/,
    );
    await setSourceActive(conn, a.id, false);
  } finally {
    await conn.pool.end();
  }
});
