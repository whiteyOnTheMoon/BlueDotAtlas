import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import {
  artifacts,
  createProject,
  getPublishedVideo,
  isPublicSlug,
  listPublishedVideos,
  migrateDatabase,
  openDatabase,
  PUBLIC_LIBRARY_LIMIT,
  videoProjects,
  videos,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('065: the public library lists only published, rights-cleared, live videos', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  const live = await createProject(conn, { title: 'Public library ' + tag });
  const gone = await createProject(conn, { title: 'Deleted library ' + tag });
  const videoIds: string[] = [];
  const artifactIds: string[] = [];
  try {
    const artifact = async (versionId: string, rights: 'cleared' | 'unreviewed', n: number) => {
      const [row] = await conn.db
        .insert(artifacts)
        .values({
          projectVersionId: versionId,
          kind: 'render',
          rightsStatus: rights,
          storageKey: `rendered/test-065/${tag}-${n}.mp4`,
        })
        .returning({ id: artifacts.id });
      artifactIds.push(row.id);
      return row.id;
    };
    const video = async (
      project: typeof live,
      values: Partial<typeof videos.$inferInsert> & { title: string },
    ) => {
      const [row] = await conn.db
        .insert(videos)
        .values({ projectId: project.project.id, projectVersionId: project.version.id, ...values })
        .returning({ id: videos.id });
      videoIds.push(row.id);
    };
    const day = 24 * 3600 * 1000;
    const past = (days: number) => new Date(Date.now() - days * day);
    await video(live, {
      title: 'Older film',
      slug: `older-${tag}`,
      status: 'published',
      publishedAt: past(3),
      durationMs: 540_000,
      finalArtifactId: await artifact(live.version.id, 'cleared', 1),
    });
    await video(live, {
      title: 'Newest film',
      slug: `newest-${tag}`,
      status: 'published',
      publishedAt: past(1),
      finalArtifactId: await artifact(live.version.id, 'cleared', 2),
    });
    await video(live, { title: 'Draft', slug: `draft-${tag}`, status: 'draft' });
    await video(live, {
      title: 'Ready, not published',
      slug: `ready-${tag}`,
      status: 'ready',
      finalArtifactId: await artifact(live.version.id, 'cleared', 3),
    });
    await video(live, {
      title: 'Rights not cleared',
      slug: `unreviewed-${tag}`,
      status: 'published',
      publishedAt: past(1),
      finalArtifactId: await artifact(live.version.id, 'unreviewed', 4),
    });
    await video(live, {
      title: 'Scheduled',
      slug: `future-${tag}`,
      status: 'published',
      publishedAt: new Date(Date.now() + day),
      finalArtifactId: await artifact(live.version.id, 'cleared', 5),
    });
    // 067: a published video without slug is rejected by the database itself.
    await assert.rejects(
      video(live, {
        title: 'No slug',
        status: 'published',
        publishedAt: past(1),
        finalArtifactId: await artifact(live.version.id, 'cleared', 6),
      }),
      (error: { cause?: { code?: string } }) => error.cause?.code === '23514',
    );
    await video(gone, {
      title: 'Deleted project',
      slug: `deleted-${tag}`,
      status: 'published',
      publishedAt: past(1),
      finalArtifactId: await artifact(gone.version.id, 'cleared', 7),
    });
    await conn.db
      .update(videoProjects)
      .set({ deletedAt: new Date() })
      .where(eq(videoProjects.id, gone.project.id));

    const ours = (await listPublishedVideos(conn)).filter((v) => v.slug.endsWith(tag));
    assert.deepEqual(
      ours.map((v) => v.title),
      ['Newest film', 'Older film'],
    );
    assert.deepEqual(Object.keys(ours[0]).sort(), [
      'durationMs',
      'hasPoster',
      'publishedAt',
      'slug',
      'title',
    ]);
    assert.equal(ours[1].durationMs, 540_000);
    assert.ok(ours[0].publishedAt instanceof Date);
    assert.ok((await listPublishedVideos(conn, 1000)).length <= PUBLIC_LIBRARY_LIMIT);
    assert.equal((await listPublishedVideos(conn, 1)).length, 1);
  } finally {
    if (videoIds.length) await conn.db.delete(videos).where(inArray(videos.id, videoIds));
    if (artifactIds.length)
      await conn.db.delete(artifacts).where(inArray(artifacts.id, artifactIds));
    await conn.pool.end();
  }
});

test('066: detail lookup by slug with poster and subtitles; every hidden case is null', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  const project = await createProject(conn, { title: 'Public detail ' + tag });
  const versionId = project.version.id;
  const videoIds: string[] = [];
  const artifactIds: string[] = [];
  try {
    const artifact = async (
      kind: 'render' | 'thumbnail' | 'subtitle',
      key: string,
      rights: 'cleared' | 'unreviewed' = 'cleared',
      deleted = false,
    ) => {
      const [row] = await conn.db
        .insert(artifacts)
        .values({
          projectVersionId: versionId,
          kind,
          rightsStatus: rights,
          storageKey: `${key.startsWith('rendered') ? '' : 'uploads/'}${key}`.replace('TAG', tag),
          checksumSha256: 'a'.repeat(64),
          deletedAt: deleted ? new Date() : null,
        })
        .returning({ id: artifacts.id });
      artifactIds.push(row.id);
      return row.id;
    };
    const video = async (slug: string, values: Partial<typeof videos.$inferInsert> = {}) => {
      const [row] = await conn.db
        .insert(videos)
        .values({
          projectId: project.project.id,
          projectVersionId: versionId,
          title: 'Film ' + slug,
          slug: `${slug}-${tag}`,
          status: 'published',
          publishedAt: new Date(Date.now() - 3600_000),
          durationMs: 61_000,
          ...values,
        })
        .returning({ id: videos.id });
      videoIds.push(row.id);
    };
    const media = await artifact('render', 'rendered/test-066/TAG-main.mp4');
    await artifact('thumbnail', 'test-066/TAG-poster-unreviewed.png', 'unreviewed');
    await artifact('thumbnail', 'test-066/TAG-poster-deleted.png', 'cleared', true);
    await artifact('thumbnail', 'test-066/TAG-poster.jpg');
    await artifact('subtitle', 'test-066/TAG-captions.srt'); // not WebVTT → ignored
    await artifact('subtitle', 'test-066/TAG-captions.vtt');
    await video('shown', { finalArtifactId: media });
    await video('video-deleted', { finalArtifactId: media, deletedAt: new Date() });
    await video('artifact-deleted', {
      finalArtifactId: await artifact('render', 'rendered/test-066/TAG-gone.mp4', 'cleared', true),
    });
    await video('in-review', { finalArtifactId: media, status: 'in_review', publishedAt: null });

    const found = await getPublishedVideo(conn, `shown-${tag}`);
    assert.ok(found);
    assert.equal(found.title, 'Film shown');
    assert.equal(found.media.storageKey, `rendered/test-066/${tag}-main.mp4`);
    assert.equal(found.poster?.storageKey, `uploads/test-066/${tag}-poster.jpg`);
    assert.equal(found.subtitles?.storageKey, `uploads/test-066/${tag}-captions.vtt`);
    assert.equal(found.hasPoster, true);
    for (const hidden of ['video-deleted', 'artifact-deleted', 'in-review', 'unknown']) {
      assert.equal(await getPublishedVideo(conn, `${hidden}-${tag}`), null, hidden);
    }
    for (const bad of ['Shown', '../etc', 'a--b', '-a', 'a'.repeat(121), '']) {
      assert.equal(isPublicSlug(bad), false, bad);
      assert.equal(await getPublishedVideo(conn, bad), null);
    }
    const listed = (await listPublishedVideos(conn)).filter((v) => v.slug.endsWith(tag));
    assert.deepEqual(
      listed.map((v) => [v.slug, v.hasPoster]),
      [[`shown-${tag}`, true]],
    );
  } finally {
    if (videoIds.length) await conn.db.delete(videos).where(inArray(videos.id, videoIds));
    if (artifactIds.length)
      await conn.db.delete(artifacts).where(inArray(artifacts.id, artifactIds));
    await conn.pool.end();
  }
});
