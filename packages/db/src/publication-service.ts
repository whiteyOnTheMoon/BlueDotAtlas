import { and, eq, isNull, sql } from 'drizzle-orm';
import { artifacts, auditEvents, videoProjects, videos } from './schema.js';
import { isPublicSlug } from './public-library-service.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 067: video publication model. Metadata edits, "ready", publish and
 * withdraw run under a row lock and write an audit entry in the same transaction.
 * Server-only: no web route calls this yet – publishing stays a manual,
 * separately approved step (M12). Database checks enforce the same rules again.
 */
export type PublicationRefusalReason =
  | 'not_found'
  | 'invalid_metadata'
  | 'slug_taken'
  | 'already_published'
  | 'not_ready'
  | 'not_published'
  | 'slug_missing'
  | 'final_artifact_missing'
  | 'final_artifact_not_cleared'
  | 'thumbnail_invalid'
  | 'project_deleted';

export class PublicationRefused extends Error {
  constructor(readonly reason: PublicationRefusalReason) {
    super('Video publication refused: ' + reason);
    this.name = 'PublicationRefused';
  }
}

export type VideoMetadataPatch = {
  title?: string;
  description?: string | null;
  language?: string;
  slug?: string | null;
  thumbnailArtifactId?: string | null;
};

const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function cleanText(value: string, max: number, multiline: boolean) {
  const text = value.trim();
  if (!text || text.length > max || CONTROL.test(text) || (!multiline && /[\r\n]/.test(text))) {
    throw new PublicationRefused('invalid_metadata');
  }
  return text;
}

type Tx = Parameters<Parameters<ReturnTypeOfOpenDatabase['db']['transaction']>[0]>[0];

async function lockVideo(tx: Tx, id: string) {
  const [row] = await tx
    .select()
    .from(videos)
    .where(and(eq(videos.id, id), isNull(videos.deletedAt)))
    .for('update');
  if (!row) throw new PublicationRefused('not_found');
  return row;
}

async function audit(
  tx: Tx,
  video: { id: string; projectId: string },
  eventType: string,
  details: Record<string, unknown>,
) {
  await tx.insert(auditEvents).values({
    projectId: video.projectId,
    targetKind: 'video',
    targetId: video.id,
    eventType,
    details,
  });
}

/** Thumbnail must be a live, rights-cleared image of the same project version. */
async function assertThumbnail(tx: Tx, versionId: string, artifactId: string) {
  const [thumb] = await tx
    .select({ id: artifacts.id, key: artifacts.storageKey })
    .from(artifacts)
    .where(
      and(
        eq(artifacts.id, artifactId),
        eq(artifacts.projectVersionId, versionId),
        eq(artifacts.kind, 'thumbnail'),
        eq(artifacts.rightsStatus, 'cleared'),
        isNull(artifacts.deletedAt),
      ),
    );
  if (!thumb?.key || !/\.(jpg|png|webp)$/.test(thumb.key)) {
    throw new PublicationRefused('thumbnail_invalid');
  }
}

/** Edit title, description, language, slug and poster. Slug and poster are frozen while published. */
export async function updateVideoMetadata(
  { db }: ReturnTypeOfOpenDatabase,
  id: string,
  patch: VideoMetadataPatch,
) {
  return db.transaction(async (tx) => {
    const before = await lockVideo(tx, id);
    const next: Partial<typeof videos.$inferInsert> = {};
    if (patch.title !== undefined) next.title = cleanText(patch.title, 160, false);
    if (patch.description !== undefined) {
      next.description =
        patch.description === null ? null : cleanText(patch.description, 2000, true);
    }
    if (patch.language !== undefined) {
      if (!LANGUAGE.test(patch.language)) throw new PublicationRefused('invalid_metadata');
      next.language = patch.language;
    }
    const public_ = patch.slug !== undefined || patch.thumbnailArtifactId !== undefined;
    if (public_ && before.status === 'published') throw new PublicationRefused('already_published');
    if (patch.slug !== undefined) {
      if (patch.slug !== null && !isPublicSlug(patch.slug)) {
        throw new PublicationRefused('invalid_metadata');
      }
      if (patch.slug !== null) {
        const [taken] = await tx
          .select({ id: videos.id })
          .from(videos)
          .where(eq(videos.slug, patch.slug));
        if (taken && taken.id !== id) throw new PublicationRefused('slug_taken');
      }
      next.slug = patch.slug;
    }
    if (patch.thumbnailArtifactId !== undefined) {
      if (patch.thumbnailArtifactId !== null) {
        await assertThumbnail(tx, before.projectVersionId, patch.thumbnailArtifactId);
      }
      next.thumbnailArtifactId = patch.thumbnailArtifactId;
    }
    if (Object.keys(next).length === 0) return before;
    const [after] = await tx
      .update(videos)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(videos.id, id))
      .returning();
    await audit(tx, before, 'video.metadata_changed', { fields: Object.keys(next).sort() });
    return after;
  });
}

/** draft / rendered / in_review → ready: needs the final file; rights are checked again on publish. */
export async function markVideoReady({ db }: ReturnTypeOfOpenDatabase, id: string) {
  return db.transaction(async (tx) => {
    const before = await lockVideo(tx, id);
    if (before.status === 'published') throw new PublicationRefused('already_published');
    if (!before.finalArtifactId) throw new PublicationRefused('final_artifact_missing');
    if (before.status === 'ready') return before;
    const [after] = await tx
      .update(videos)
      .set({ status: 'ready', updatedAt: new Date() })
      .where(eq(videos.id, id))
      .returning();
    await audit(tx, before, 'video.ready', { from: before.status });
    return after;
  });
}

/** ready → published, only if every public rule holds right now. */
export async function publishVideo({ db }: ReturnTypeOfOpenDatabase, id: string) {
  return db.transaction(async (tx) => {
    const before = await lockVideo(tx, id);
    if (before.status === 'published') throw new PublicationRefused('already_published');
    if (before.status !== 'ready') throw new PublicationRefused('not_ready');
    if (!before.slug || !isPublicSlug(before.slug)) throw new PublicationRefused('slug_missing');
    if (!before.finalArtifactId) throw new PublicationRefused('final_artifact_missing');
    const [project] = await tx
      .select({ id: videoProjects.id })
      .from(videoProjects)
      .where(and(eq(videoProjects.id, before.projectId), isNull(videoProjects.deletedAt)));
    if (!project) throw new PublicationRefused('project_deleted');
    const [media] = await tx
      .select({ rights: artifacts.rightsStatus, key: artifacts.storageKey })
      .from(artifacts)
      .where(and(eq(artifacts.id, before.finalArtifactId), isNull(artifacts.deletedAt)));
    if (!media?.key) throw new PublicationRefused('final_artifact_missing');
    if (media.rights !== 'cleared') throw new PublicationRefused('final_artifact_not_cleared');
    if (before.thumbnailArtifactId) {
      await assertThumbnail(tx, before.projectVersionId, before.thumbnailArtifactId);
    }
    const [after] = await tx
      .update(videos)
      .set({ status: 'published', publishedAt: sql`now()`, updatedAt: new Date() })
      .where(eq(videos.id, id))
      .returning();
    await audit(tx, before, 'video.published', { slug: before.slug });
    return after;
  });
}

/** published → ready: disappears from the grid and its public URL at once. */
export async function withdrawVideo({ db }: ReturnTypeOfOpenDatabase, id: string) {
  return db.transaction(async (tx) => {
    const before = await lockVideo(tx, id);
    if (before.status !== 'published') throw new PublicationRefused('not_published');
    const [after] = await tx
      .update(videos)
      .set({ status: 'ready', publishedAt: null, updatedAt: new Date() })
      .where(eq(videos.id, id))
      .returning();
    await audit(tx, before, 'video.withdrawn', { slug: before.slug });
    return after;
  });
}
