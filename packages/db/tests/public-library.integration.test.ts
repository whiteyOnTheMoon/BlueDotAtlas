import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import {
  artifacts,
  createProject,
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
    await video(live, {
      title: 'No slug',
      status: 'published',
      publishedAt: past(1),
      finalArtifactId: await artifact(live.version.id, 'cleared', 6),
    });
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
    assert.deepEqual(Object.keys(ours[0]).sort(), ['durationMs', 'publishedAt', 'slug', 'title']);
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
