import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { initialSearchPlan } from '@bluedotatlas/core/media-initial-search';
import { fetchProviderJson, MediaRegistry, runInitialSearch } from '@bluedotatlas/providers/media';
import {
  claimDueSource,
  completeSourceFetch,
  createMediaAsset,
  createProject,
  createSource,
  getMediaSearch,
  initialSearchSource,
  listTopicClusters,
  MediaSearchStale,
  migrateDatabase,
  NoProjectTopic,
  openDatabase,
  ProjectMediaLocked,
  rebuildTopicClusters,
  recordMediaSearchRun,
  selectProjectTopic,
  transitionProjectStatus,
  type IngestEntry,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const key = (s: string) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

/** A synthetic provider behind an injected fetch: nothing leaves the machine. */
function fakeRegistry(tag: string) {
  const host = 'archive.qa-107.example';
  const item = (n: string, kind: 'image' | 'video', w: number, h: number, title: string) => ({
    provider: 'qa_archive',
    providerAssetId: tag + '-' + n,
    kind,
    title,
    description: null,
    creator: 'Synthetic',
    originUrl: `https://${host}/item/${n}`,
    publishedAt: new Date().toISOString(),
    width: w,
    height: h,
    durationMs: kind === 'video' ? 8000 : null,
    preview: { url: `https://${host}/thumb/${n}.jpg`, width: 320, height: 180 },
    tags: [],
  });
  const adapter = {
    id: 'qa_archive',
    name: 'QA archive',
    kinds: ['image', 'video'] as const,
    optional: false,
    hosts: [host],
    keyVariable: null,
    termsUrl: `https://${host}/terms`,
    termsSummary: 'Synthetic terms.',
    termsCheckedOn: '2026-12-14',
    async search(q: { text: string; page: number; perPage: number }, ctx: never) {
      const data = await fetchProviderJson<{ ids: string[] }>(
        'qa_archive',
        `https://${host}/search?q=${encodeURIComponent(q.text)}`,
        ctx,
        { hosts: [host] },
      );
      const all = {
        storm: item('storm', 'video', 1920, 1080, 'Hurricane Ysolde over Jamaica from orbit'),
        coast: item('coast', 'image', 1280, 720, 'Jamaica coast'),
        tiny: item('tiny', 'image', 300, 600, 'Old storm photo'),
      } as const;
      return {
        provider: 'qa_archive',
        candidates: data.ids.map((id) => all[id as keyof typeof all]),
        page: q.page,
        perPage: q.perPage,
        total: data.ids.length,
        hasMore: false,
      };
    },
    async details(): Promise<never> {
      throw new Error('not used');
    },
  };
  const fetchImpl = (async (u: string) => {
    const q = new URL(u).searchParams.get('q') ?? '';
    if (/fail/i.test(q)) return new Response('nope', { status: 500 });
    const ids = /satellite|from space/i.test(q)
      ? ['storm']
      : /jamaica/i.test(q)
        ? ['storm', 'coast']
        : ['storm', 'tiny'];
    return new Response(JSON.stringify({ ids }), {
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return new MediaRegistry([adapter as never], { env: {}, fetchImpl });
}

test('107: the first media search is planned from the snapshot, versioned and append-only', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  try {
    await conn.pool.query('UPDATE news_sources SET active = false');
    const source = await createSource(conn, {
      name: 'Search 107 ' + tag,
      kind: 'rss',
      baseUrl: 'https://feeds.example.org/107/' + tag + '.xml',
      fetchIntervalMinutes: 15,
      active: true,
      usageTerms: 'Synthetic 107 source.',
    });
    const claim = await claimDueSource(conn, 30_000);
    assert.equal(claim?.sourceId, source.id);
    const entries: IngestEntry[] = [
      {
        dedupeKey: key(tag + 'a1'),
        url: 'https://feeds.example.org/107/' + tag + '/a1',
        title: 'Hurricane Ysolde nears Jamaica [' + tag + ']',
        summary: 'Hurricane Ysolde strengthened near Jamaica.',
        author: null,
        publishedAt: hoursAgo(30),
      },
    ];
    await completeSourceFetch(conn, claim!, {
      worker: 'qa-107',
      startedAt: new Date(),
      durationMs: 4,
      outcome: 'ok',
      feedFormat: 'rss2',
      entries,
    });
    await conn.pool.query('UPDATE news_sources SET active = false WHERE id = $1', [source.id]);
    await rebuildTopicClusters(conn);
    const topic = (await listTopicClusters(conn, { limit: 200 })).find((c) =>
      c.members.some((m) => m.title.endsWith('[' + tag + ']')),
    )!;
    assert.ok(topic);

    // Without a topic there is nothing to plan.
    const { project } = await createProject(conn, { title: 'Search 107 ' + tag });
    await assert.rejects(initialSearchSource(conn, project.id), NoProjectTopic);
    const empty = await getMediaSearch(conn, project.id);
    assert.equal(empty.run, null);
    assert.equal(empty.snapshotVersion, null);

    await selectProjectTopic(conn, project.id, topic.key);
    const source1 = await initialSearchSource(conn, project.id);
    assert.equal(source1.snapshotVersion, 1);
    const plan = initialSearchPlan(source1);
    assert.equal(plan.place, 'Jamaica');
    assert.equal(plan.event, 'hurricane');
    assert.ok(plan.keywords.includes('Ysolde'));
    assert.ok(plan.queries.some((q) => q.text === 'hurricane Jamaica'));
    assert.deepEqual(initialSearchPlan(source1), plan, 'the plan is deterministic');

    // A search run against the synthetic provider.
    const ran = await runInitialSearch(fakeRegistry(tag), plan);
    assert.equal(ran.suggestions[0]!.candidate.providerAssetId, tag + '-storm');
    assert.ok(ran.suggestions[0]!.reasons.includes('several_queries'));
    const stored = await recordMediaSearchRun(conn, project.id, { plan, ...ran });
    assert.equal(stored.run?.version, 1);
    assert.equal(stored.run?.snapshotVersion, 1);
    assert.equal(stored.stale, false);
    assert.equal(stored.results.length, ran.suggestions.length);
    assert.equal(stored.results[0]!.rank, 1);
    assert.equal(
      stored.results[0]!.candidate.previewUrl,
      'https://archive.qa-107.example/thumb/storm.jpg',
    );
    assert.equal(stored.results[0]!.library, null);

    // A library item is marked; a second run is the next version, the first stays readable.
    await createMediaAsset(conn, {
      provider: 'qa_archive',
      providerAssetId: tag + '-coast',
      kind: 'image',
      title: 'Jamaica coast',
      originUrl: 'https://archive.qa-107.example/item/coast',
      creator: 'Synthetic',
      mimeType: 'image/jpeg',
      fileSha256: null,
      sizeBytes: null,
      durationMs: null,
      width: 1280,
      height: 720,
    });
    const second = await recordMediaSearchRun(conn, project.id, { plan, ...ran });
    assert.equal(second.run?.version, 2);
    assert.deepEqual(
      second.versions.map((v) => v.version),
      [2, 1],
    );
    assert.ok(second.results.find((r) => r.providerAssetId === tag + '-coast')?.library);
    assert.equal((await getMediaSearch(conn, project.id, 1)).run?.version, 1);

    // A plan from another snapshot version is refused.
    await assert.rejects(
      recordMediaSearchRun(conn, project.id, {
        plan: { ...plan, snapshotVersion: 99 },
        ...ran,
      }),
      MediaSearchStale,
    );

    // Append-only.
    await assert.rejects(
      conn.pool.query('UPDATE media_search_runs SET result_count = 0 WHERE project_id = $1', [
        project.id,
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(
        'DELETE FROM media_search_results WHERE run_id IN (SELECT id FROM media_search_runs WHERE project_id = $1)',
        [project.id],
      ),
      /append-only/,
    );
    const audit = await conn.pool.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM audit_events
       WHERE project_id = $1 AND event_type = 'project.media_search'`,
      [project.id],
    );
    assert.equal(audit.rows[0]!.n, 2);

    // Locked in review.
    await transitionProjectStatus(conn, project.id, 'in_progress');
    await transitionProjectStatus(conn, project.id, 'in_review');
    await assert.rejects(
      recordMediaSearchRun(conn, project.id, { plan, ...ran }),
      ProjectMediaLocked,
    );
  } finally {
    await conn.pool.end();
  }
});
