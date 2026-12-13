import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { parseClaimInput, parseEvidenceInput } from '@bluedotatlas/core/claims';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  acceptTopicUpdates,
  addEvidence,
  createClaim,
  createProject,
  deleteSource,
  getTopicSnapshot,
  getTopicSnapshots,
  listTopicClusters,
  migrateDatabase,
  ProjectTopicLocked,
  selectProjectTopic,
  transitionProjectStatus,
  openDatabase,
  rebuildTopicClusters,
  type IngestEntry,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const key = (s: string) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

test('095: a selected topic is frozen; later news are reported as changes, not overwritten', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const ingest = async (name: string, items: [string, string, string, number][]) => {
      const source = await createSource(conn, {
        name: 'Snapshot 095 ' + name + ' ' + tag,
        kind: 'rss',
        baseUrl: 'https://feeds.example.org/095/' + tag + '/' + name + '.xml',
        fetchIntervalMinutes: 15,
        active: true,
        usageTerms: 'Synthetic 095 source.',
      });
      const claim = await claimDueSource(conn, 30_000);
      assert.equal(claim?.sourceId, source.id);
      const entries: IngestEntry[] = items.map(([slug, title, summary, h]) => ({
        dedupeKey: key(tag + slug),
        url: 'https://feeds.example.org/095/' + tag + '/' + slug,
        title: title + ' [' + tag + ']',
        summary,
        author: null,
        publishedAt: hoursAgo(h),
      }));
      await completeSourceFetch(conn, claim!, {
        worker: 'qa-095',
        startedAt: new Date(),
        durationMs: 4,
        outcome: 'ok',
        feedFormat: 'rss2',
        entries,
      });
      await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
      return source;
    };
    // Synthetic texts. The tag in every title keeps these items apart from other test data.
    await ingest('a', [
      ['a1', 'Hurricane Talia nears Belize', 'Hurricane Talia strengthened near Belize.', 30],
    ]);
    await rebuildTopicClusters(conn);
    const find = async () =>
      (await listTopicClusters(conn, { limit: 200 })).find((c) =>
        c.members.some((m) => m.title.endsWith('[' + tag + ']')),
      )!;
    const topic = await find();
    const claim = await createClaim(
      conn,
      parseClaimInput({
        topicKey: topic.key,
        statement: 'Central pressure fell to 950 hPa.',
        kind: 'measurement',
        value: 950,
        unit: 'hPa',
        observedAt: hoursAgo(28),
      }),
    );
    await addEvidence(
      conn,
      claim.id,
      parseEvidenceInput({
        kind: 'primary',
        url: 'https://data.example.org/' + tag,
        publisher: 'Example Center',
        locator: 'Advisory 3',
      }),
    );

    const { project } = await createProject(conn, { title: 'Snapshot 095 ' + tag });
    await selectProjectTopic(conn, project.id, topic.key);
    let state = await getTopicSnapshots(conn, project.id);
    assert.equal(state.latest?.version, 1);
    assert.equal(state.latest?.reason, 'selected');
    assert.equal(state.latest?.content.reports.length, 1);
    assert.deepEqual(state.updates, { changed: false, changes: [] });
    const frozen = state.latest!;

    // Later news: a new report joins the topic and the claim changes.
    await ingest('b', [
      ['b1', 'Hurricane Talia makes landfall in Belize', 'Hurricane Talia hit Belize.', 2],
    ]);
    await rebuildTopicClusters(conn);
    assert.equal((await find()).key, topic.key, 'the cluster key is stable across rebuilds');
    await conn.pool.query('UPDATE claims SET value = 948 WHERE id = $1', [claim.id]);
    state = await getTopicSnapshots(conn, project.id);
    assert.equal(state.latest?.version, 1);
    assert.equal(state.updates?.changed, true);
    const kinds = state.updates!.changes.map((c) => c.kind);
    assert.ok(kinds.includes('report_added'), kinds.join());
    assert.ok(state.updates!.changes.some((c) => c.text.includes('figure 950 hPa → 948 hPa')));
    // Version 1 is untouched: same hash, same content.
    const again = await getTopicSnapshot(conn, project.id, 1);
    assert.equal(again?.contentHash, frozen.contentHash);
    assert.deepEqual(again?.content, frozen.content);
    await assert.rejects(
      conn.pool.query('UPDATE topic_snapshots SET reason = $1 WHERE project_id = $2', [
        'selected',
        project.id,
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM topic_snapshots WHERE project_id = $1', [project.id]),
      /append-only/,
    );

    // Accepting the updates freezes version 2; accepting again without changes adds nothing.
    const accepted = await acceptTopicUpdates(conn, project.id);
    assert.equal(accepted.created, true);
    assert.equal(accepted.latest?.version, 2);
    assert.equal(accepted.latest?.reason, 'accepted_updates');
    assert.equal(accepted.latest?.content.reports.length, 2);
    assert.deepEqual(accepted.updates, { changed: false, changes: [] });
    assert.equal((await acceptTopicUpdates(conn, project.id)).created, false);
    assert.deepEqual(
      accepted.versions.map((v) => v.version),
      [2, 1],
    );
    assert.equal((await getTopicSnapshot(conn, project.id, 1))?.contentHash, frozen.contentHash);

    // In review nothing can be accepted; the snapshots stay readable.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    await assert.rejects(acceptTopicUpdates(conn, project.id), ProjectTopicLocked);
    assert.equal((await getTopicSnapshots(conn, project.id)).latest?.version, 2);
  } finally {
    const own = await conn.pool.query('SELECT id FROM news_sources WHERE name LIKE $1', [
      'Snapshot 095 %' + tag,
    ]);
    for (const row of own.rows) await deleteSource(conn, row.id);
    await conn.pool.end();
  }
});
