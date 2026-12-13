import { and, desc, eq, isNotNull, isNull, like, lte, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { artifacts, videoProjects, videos } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmaps 065/066: the only database reads of the public pages. A video is
 * public only if it is published (status, timestamp not in the future, slug),
 * neither it nor its final artifact nor its project is deleted, and the final
 * artifact is rights-cleared. Public fields only – storage keys stay server-side.
 */
export const PUBLIC_LIBRARY_LIMIT = 24;
export const PUBLIC_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG_LENGTH = 120;

export type PublicLibraryVideo = {
  title: string;
  slug: string;
  durationMs: number | null;
  publishedAt: Date;
  hasPoster: boolean;
};

/** Server-only: includes storage keys for the public media routes; never render these. */
export type PublicVideoDetail = PublicLibraryVideo & {
  description: string | null;
  language: string;
  media: { storageKey: string; sha256: string | null };
  poster: { storageKey: string; sha256: string | null } | null;
  subtitles: { storageKey: string; sha256: string | null } | null;
};

const finalArtifact = alias(artifacts, 'final_artifact');
const thumbnail = alias(artifacts, 'explicit_thumbnail');

function publicVideo(): SQL {
  return and(
    eq(videos.status, 'published'),
    isNotNull(videos.slug),
    isNotNull(videos.publishedAt),
    lte(videos.publishedAt, sql`now()`),
    isNull(videos.deletedAt),
    eq(finalArtifact.rightsStatus, 'cleared'),
    isNull(finalArtifact.deletedAt),
    isNotNull(finalArtifact.storageKey),
    isNull(videoProjects.deletedAt),
  ) as SQL;
}

/** Newest rights-cleared companion file (poster or subtitles) of the same project version. */
function companion(
  kind: 'thumbnail' | 'subtitle',
  versionId: SQL | string = sql`${videos.projectVersionId}`,
) {
  const extensions =
    kind === 'thumbnail'
      ? or(
          like(artifacts.storageKey, '%.jpg'),
          like(artifacts.storageKey, '%.png'),
          like(artifacts.storageKey, '%.webp'),
        )
      : like(artifacts.storageKey, '%.vtt');
  return and(
    typeof versionId === 'string'
      ? eq(artifacts.projectVersionId, versionId)
      : sql`${artifacts.projectVersionId} = ${versionId}`,
    eq(artifacts.kind, kind),
    eq(artifacts.rightsStatus, 'cleared'),
    isNull(artifacts.deletedAt),
    isNotNull(artifacts.storageKey),
    extensions,
  ) as SQL;
}

/** 067: the video's own poster (thumbnail_artifact_id) wins when it is live and cleared. */
const explicitPoster = and(
  eq(thumbnail.kind, 'thumbnail'),
  eq(thumbnail.rightsStatus, 'cleared'),
  isNull(thumbnail.deletedAt),
  isNotNull(thumbnail.storageKey),
  sql`${thumbnail.projectVersionId} = ${videos.projectVersionId}`,
  or(
    like(thumbnail.storageKey, '%.jpg'),
    like(thumbnail.storageKey, '%.png'),
    like(thumbnail.storageKey, '%.webp'),
  ),
) as SQL;
const posterExists = sql<boolean>`(${thumbnail.id} IS NOT NULL OR EXISTS (SELECT 1 FROM ${artifacts} WHERE ${companion('thumbnail')}))`;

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
      hasPoster: posterExists,
    })
    .from(videos)
    .innerJoin(videoProjects, eq(videoProjects.id, videos.projectId))
    .innerJoin(finalArtifact, eq(finalArtifact.id, videos.finalArtifactId))
    .leftJoin(thumbnail, and(eq(thumbnail.id, videos.thumbnailArtifactId), explicitPoster))
    .where(publicVideo())
    .orderBy(desc(videos.publishedAt), desc(videos.id))
    .limit(bounded);
  return rows.map((row) => ({
    title: row.title,
    slug: row.slug as string,
    durationMs: row.durationMs,
    publishedAt: row.publishedAt as Date,
    hasPoster: Boolean(row.hasPoster),
  }));
}

export function isPublicSlug(slug: unknown): slug is string {
  return (
    typeof slug === 'string' && slug.length <= MAX_SLUG_LENGTH && PUBLIC_SLUG_PATTERN.test(slug)
  );
}

/** One published video by slug, or null (unknown, unpublished, uncleared, deleted, scheduled). */
export async function getPublishedVideo(
  { db }: ReturnTypeOfOpenDatabase,
  slug: string,
): Promise<PublicVideoDetail | null> {
  if (!isPublicSlug(slug)) return null;
  const [row] = await db
    .select({
      title: videos.title,
      slug: videos.slug,
      durationMs: videos.durationMs,
      publishedAt: videos.publishedAt,
      description: videos.description,
      language: videos.language,
      versionId: videos.projectVersionId,
      mediaKey: finalArtifact.storageKey,
      mediaSha: finalArtifact.checksumSha256,
      posterKey: thumbnail.storageKey,
      posterSha: thumbnail.checksumSha256,
    })
    .from(videos)
    .innerJoin(videoProjects, eq(videoProjects.id, videos.projectId))
    .innerJoin(finalArtifact, eq(finalArtifact.id, videos.finalArtifactId))
    .leftJoin(thumbnail, and(eq(thumbnail.id, videos.thumbnailArtifactId), explicitPoster))
    .where(and(publicVideo(), eq(videos.slug, slug)))
    .limit(1);
  if (!row) return null;
  const pick = async (kind: 'thumbnail' | 'subtitle') => {
    const [found] = await db
      .select({ storageKey: artifacts.storageKey, sha256: artifacts.checksumSha256 })
      .from(artifacts)
      .where(companion(kind, row.versionId))
      .orderBy(desc(artifacts.createdAt), desc(artifacts.id))
      .limit(1);
    return found ? { storageKey: found.storageKey as string, sha256: found.sha256 } : null;
  };
  const poster = row.posterKey
    ? { storageKey: row.posterKey, sha256: row.posterSha }
    : await pick('thumbnail');
  return {
    title: row.title,
    slug: row.slug as string,
    durationMs: row.durationMs,
    publishedAt: row.publishedAt as Date,
    description: row.description,
    language: row.language,
    hasPoster: poster !== null,
    media: { storageKey: row.mediaKey as string, sha256: row.mediaSha },
    poster,
    subtitles: await pick('subtitle'),
  };
}
