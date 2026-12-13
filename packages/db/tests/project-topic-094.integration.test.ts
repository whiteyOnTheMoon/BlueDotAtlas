import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  claimDueSource,
  completeSourceFetch,
  createSource,
  createProject,
  deleteSource,
  getProjectTopic,
  listTopicClusters,
  migrateDatabase,
  ProjectTopicLocked,
  selectProjectTopic,
  TopicNotFound,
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

test('094: a topic is assigned to a project bindingly, audited, and locked in review', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const ingest = async (name: string, items: [string, string, string, number][]) => {
      const source = await createSource(conn, {
        name: 'Topic 094 ' + name + ' ' + tag,
        kind: 'rss',
        baseUrl: 'https://feeds.example.org/094/' + tag + '/' + name + '.xml',
        fetchIntervalMinutes: 15,
        active: true,
        usageTerms: 'Synthetic 094 source.',
      });
      const claim = await claimDueSource(conn, 30_000);
      assert.equal(claim?.sourceId, source.id);
      const entries: IngestEntry[] = items.map(([slug, title, summary, h]) => ({
        dedupeKey: key(tag + slug),
        url: 'https://feeds.example.org/094/' + tag + '/' + slug,
        title: title + ' [' + tag + ']',
        summary,
        author: null,
        publishedAt: hoursAgo(h),
      }));
      await completeSourceFetch(conn, claim!, {
        worker: 'qa-094',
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
      ['a1', 'Hurricane Vela nears Cuba', 'Hurricane Vela strengthened near Cuba.', 20],
    ]);
    await ingest('b', [
      [
        'b1',
        'Earthquake of magnitude 6.4 shakes Chile',
        'A magnitude 6.4 earthquake hit Chile.',
        10,
      ],
    ]);
    await rebuildTopicClusters(conn);
    const ours = (await listTopicClusters(conn, { limit: 200 })).filter((c) =>
      c.members.some((m) => m.title.endsWith('[' + tag + ']')),
    );
    assert.equal(ours.length, 2);
    const [first, second] = ours as [(typeof ours)[0], (typeof ours)[0]];

    const { project } = await createProject(conn, { title: 'Topic 094 ' + tag });
    const empty = await getProjectTopic(conn, project.id);
    assert.deepEqual(
      [empty.topicKey, empty.topic, empty.missing, empty.locked],
      [null, null, false, false],
    );

    const chosen = await selectProjectTopic(conn, project.id, first.key);
    assert.equal(chosen.topicKey, first.key);
    assert.equal(chosen.label, first.label);
    assert.ok(chosen.selectedAt);
    assert.equal(chosen.topic?.id, first.id);
    // Same key again: no new audit event.
    await selectProjectTopic(conn, project.id, first.key);
    const changed = await selectProjectTopic(conn, project.id, second.key);
    assert.equal(changed.topicKey, second.key);
    const audit = await conn.pool.query(
      `SELECT event_type, details FROM audit_events WHERE project_id = $1 AND event_type IN ('project.topic_selected', 'project.topic_cleared') ORDER BY created_at, id`,
      [project.id],
    );
    assert.deepEqual(
      audit.rows.map((r) => [r.event_type, r.details.from, r.details.to]),
      [
        ['project.topic_selected', null, first.key],
        ['project.topic_selected', first.key, second.key],
      ],
    );

    await assert.rejects(
      selectProjectTopic(conn, project.id, 'c-00000000-0000-4000-8000-000000000000'),
      TopicNotFound,
    );
    // A label must accompany a key (CHECK).
    await assert.rejects(
      conn.pool.query('UPDATE video_projects SET topic_label = NULL WHERE id = $1', [project.id]),
      /video_projects_topic/,
    );

    // In review the choice is binding.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    await assert.rejects(selectProjectTopic(conn, project.id, null), ProjectTopicLocked);
    const locked = await getProjectTopic(conn, project.id);
    assert.equal(locked.locked, true);
    assert.equal(locked.topicKey, second.key);

    // A topic whose cluster disappeared is reported as missing, not silently dropped.
    await conn.pool.query(
      `UPDATE video_projects SET topic_key = 'c-00000000-0000-4000-8000-000000000001' WHERE id = $1`,
      [project.id],
    );
    const gone = await getProjectTopic(conn, project.id);
    assert.deepEqual([gone.missing, gone.topic], [true, null]);
  } finally {
    const own = await conn.pool.query('SELECT id FROM news_sources WHERE name LIKE $1', [
      'Topic 094 %' + tag,
    ]);
    for (const row of own.rows) await deleteSource(conn, row.id);
    await conn.pool.end();
  }
});
