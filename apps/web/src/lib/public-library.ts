import {
  listPublishedVideos,
  openDatabase,
  type PublicLibraryVideo,
} from '@bluedotatlas/db/public';

export type PublicLibrary = { available: true; items: PublicLibraryVideo[] } | { available: false };

/**
 * Roadmap 065: published, rights-cleared videos for the public start page.
 * Fails closed: without a database the page shows a neutral notice, never an error.
 */
export async function readPublicLibrary(): Promise<PublicLibrary> {
  try {
    const connection = openDatabase();
    try {
      return { available: true, items: await listPublishedVideos(connection) };
    } finally {
      await connection.pool.end();
    }
  } catch {
    return { available: false };
  }
}

export function formatRuntime(durationMs: number | null) {
  if (durationMs === null || durationMs <= 0) return null;
  const minutes = Math.max(1, Math.round(durationMs / 60000));
  return minutes + ' min';
}

export function formatPublished(date: Date) {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/** 067: English name of a BCP-47 language tag for the subtitle menu ("de" → "German"). */
export function languageLabel(tag: string) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}
