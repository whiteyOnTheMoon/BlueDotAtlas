import { and, desc, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { artifacts, videoProjects, videos } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 065: the only database read of the public start page. A video is
 * listed only if it is published (status, timestamp not in the future, slug),
 * its final artifact is rights-cleared and its project is not deleted.
 * Returns public fields only – never ids of projects, storage keys or rights notes.
 */
export const PUBLIC_LIBRARY_LIMIT = 24;

export type PublicLibraryVideo = {
  title: string;
  slug: string;
  durationMs: number | null;
  publishedAt: Date;
};

export async function listPublishedVideos(
  { db }: ReturnTypeOfOpenDatabase,
  limit = PUBLIC_LIBRARY_LIMIT,
): Promise<PublicLibraryVideo[]> {
  const bounded = Math.max(1, Math.min(PUBLIC_LIBRARY_LIMIT, Math.trunc(limit)));
  const rows = await db
    .select({
      title: videos.title,
      slug: videos.slug,
      durationMs: videos.durationMs,
      publishedAt: videos.publishedAt,
    })
    .from(videos)
    .innerJoin(videoProjects, eq(videoProjects.id, videos.projectId))
    .innerJoin(artifacts, eq(artifacts.id, videos.finalArtifactId))
    .where(
      and(
        eq(videos.status, 'published'),
        isNotNull(videos.slug),
        isNotNull(videos.publishedAt),
        lte(videos.publishedAt, sql`now()`),
        eq(artifacts.rightsStatus, 'cleared'),
        isNull(videoProjects.deletedAt),
      ),
    )
    .orderBy(desc(videos.publishedAt), desc(videos.id))
    .limit(bounded);
  return rows.map((row) => ({
    title: row.title,
    slug: row.slug as string,
    durationMs: row.durationMs,
    publishedAt: row.publishedAt as Date,
  }));
}
