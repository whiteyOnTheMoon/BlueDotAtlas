import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import {
  artifacts,
  auditEvents,
  createProject,
  getPublishedVideo,
  listPublishedVideos,
  markVideoReady,
  migrateDatabase,
  openDatabase,
  PublicationRefused,
  publishVideo,
  updateVideoMetadata,
  videos,
  withdrawVideo,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const refused = (reason: string) => (error: unknown) =>
  error instanceof PublicationRefused && error.reason === reason;

test('067: only publishable videos are published; unpublished ones are neither listed nor reachable', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = Date.now().toString(36);
  const project = await createProject(conn, { title: 'Publication ' + tag });
  const other = await createProject(conn, { title: 'Publication other ' + tag });
  const versionId = project.version.id;
  const videoIds: string[] = [];
  const artifactIds: string[] = [];
  const artifact = async (
    kind: 'render' | 'thumbnail',
    key: string,
    rights: 'cleared' | 'unreviewed',
    version = versionId,
  ) => {
    const [row] = await conn.db
      .insert(artifacts)
      .values({ projectVersionId: version, kind, rightsStatus: rights, storageKey: key })
      .returning({ id: artifacts.id });
    artifactIds.push(row.id);
    return row.id;
  };
  try {
    const media = await artifact('render', `rendered/test-067/${tag}.mp4`, 'unreviewed');
    const [film] = await conn.db
      .insert(videos)
      .values({
        projectId: project.project.id,
        projectVersionId: versionId,
        title: 'Draft film',
        finalArtifactId: media,
        durationMs: 600_000,
      })
      .returning();
    videoIds.push(film.id);
    const [rival] = await conn.db
      .insert(videos)
      .values({
        projectId: other.project.id,
        projectVersionId: other.version.id,
        title: 'Rival',
        slug: `taken-${tag}`,
      })
      .returning();
    videoIds.push(rival.id);
    assert.equal(film.language, 'en', 'language defaults to English');

    // Metadata validation.
    for (const patch of [
      { slug: 'Not A Slug' },
      { slug: 'a'.repeat(121) },
      { language: 'english' },
      { title: '   ' },
      { title: 'two\nlines' },
      { description: 'x'.repeat(2001) },
    ]) {
      await assert.rejects(updateVideoMetadata(conn, film.id, patch), refused('invalid_metadata'));
    }
    await assert.rejects(
      updateVideoMetadata(conn, film.id, { slug: `taken-${tag}` }),
      refused('slug_taken'),
    );
    await assert.rejects(
      updateVideoMetadata(conn, film.id, { thumbnailArtifactId: media }),
      refused('thumbnail_invalid'),
      'a render is not a thumbnail',
    );
    const unclearedThumb = await artifact(
      'thumbnail',
      `uploads/test-067/${tag}-u.jpg`,
      'unreviewed',
    );
    const foreignThumb = await artifact(
      'thumbnail',
      `uploads/test-067/${tag}-f.jpg`,
      'cleared',
      other.version.id,
    );
    for (const thumb of [unclearedThumb, foreignThumb]) {
      await assert.rejects(
        updateVideoMetadata(conn, film.id, { thumbnailArtifactId: thumb }),
        refused('thumbnail_invalid'),
      );
    }
    const thumb = await artifact('thumbnail', `uploads/test-067/${tag}-poster.webp`, 'cleared');
    const edited = await updateVideoMetadata(conn, film.id, {
      title: '  Why Hurricanes Grow  ',
      description: 'A ten-minute film.\nSecond paragraph.',
      language: 'de',
      slug: `hurricanes-${tag}`,
      thumbnailArtifactId: thumb,
    });
    assert.equal(edited.title, 'Why Hurricanes Grow');
    assert.equal(edited.language, 'de');

    // Not ready → refused; rights not cleared → refused; nothing public.
    await assert.rejects(publishVideo(conn, film.id), refused('not_ready'));
    await markVideoReady(conn, film.id);
    await assert.rejects(publishVideo(conn, film.id), refused('final_artifact_not_cleared'));
    const isListed = async () =>
      (await listPublishedVideos(conn)).some((v) => v.slug === `hurricanes-${tag}`);
    assert.equal(await isListed(), false, 'ready is not public: not in the grid');
    assert.equal(await getPublishedVideo(conn, `hurricanes-${tag}`), null, 'nor by URL');
    await assert.rejects(withdrawVideo(conn, film.id), refused('not_published'));

    // Cleared → published, with explicit poster, description and language.
    await conn.db.update(artifacts).set({ rightsStatus: 'cleared' }).where(eq(artifacts.id, media));
    const published = await publishVideo(conn, film.id);
    assert.equal(published.status, 'published');
    assert.ok(published.publishedAt instanceof Date);
    assert.equal(await isListed(), true);
    const detail = await getPublishedVideo(conn, `hurricanes-${tag}`);
    assert.equal(detail?.description, 'A ten-minute film.\nSecond paragraph.');
    assert.equal(detail?.language, 'de');
    assert.equal(detail?.poster?.storageKey, `uploads/test-067/${tag}-poster.webp`);
    await assert.rejects(publishVideo(conn, film.id), refused('already_published'));
    await assert.rejects(
      updateVideoMetadata(conn, film.id, { slug: `renamed-${tag}` }),
      refused('already_published'),
      'slug is frozen while published',
    );
    await updateVideoMetadata(conn, film.id, { description: 'Corrected text.' });

    // Withdraw → gone from grid and URL at once, date cleared.
    const withdrawn = await withdrawVideo(conn, film.id);
    assert.equal(withdrawn.status, 'ready');
    assert.equal(withdrawn.publishedAt, null);
    assert.equal(await isListed(), false);
    assert.equal(await getPublishedVideo(conn, `hurricanes-${tag}`), null);

    // The database enforces the same rules without the service.
    const violations = [
      { status: 'published' as const, publishedAt: new Date(), slug: null },
      { status: 'ready' as const, publishedAt: new Date() },
      { slug: 'Bad Slug' },
      { language: 'english' },
    ];
    for (const values of violations) {
      await assert.rejects(
        conn.db.update(videos).set(values).where(eq(videos.id, film.id)),
        (error: { cause?: { code?: string } }) => error.cause?.code === '23514',
        JSON.stringify(values),
      );
    }

    const events = await conn.db
      .select({ type: auditEvents.eventType })
      .from(auditEvents)
      .where(eq(auditEvents.targetId, film.id));
    assert.deepEqual(events.map((e) => e.type).sort(), [
      'video.metadata_changed',
      'video.metadata_changed',
      'video.published',
      'video.ready',
      'video.withdrawn',
    ]);
  } finally {
    if (videoIds.length) await conn.db.delete(videos).where(inArray(videos.id, videoIds));
    if (artifactIds.length)
      await conn.db.delete(artifacts).where(inArray(artifacts.id, artifactIds));
    await conn.pool.end();
  }
});
