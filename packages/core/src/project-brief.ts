/**
 * Roadmap 131 (DEC-162): the "New Video" basics of a project – working title, desired language,
 * optional target length and a note. Creating a project stores them as brief revision 1 in the
 * same transaction and starts no background job; later changes are new revisions.
 */
export const PROJECT_BRIEF_VERSION = 'project-brief-131-v1';

export const projectLanguages = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl'] as const;
export type ProjectLanguage = (typeof projectLanguages)[number];
export const LANGUAGE_LABELS: Record<ProjectLanguage, string> = {
  en: 'English',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  nl: 'Dutch',
};
export const DEFAULT_LANGUAGE: ProjectLanguage = 'en';
export const TARGET_MINUTES_MIN = 1;
export const TARGET_MINUTES_MAX = 60;
export const TITLE_MAX = 160;
export const NOTE_MAX = 2000;

export type ProjectBriefInput = {
  language: ProjectLanguage;
  targetMinutes: number | null;
  note: string | null;
};

export class ProjectBriefInvalid extends Error {
  constructor(readonly field: string) {
    super('Invalid project basics: ' + field);
    this.name = 'ProjectBriefInvalid';
  }
}

export function isProjectLanguage(value: unknown): value is ProjectLanguage {
  return typeof value === 'string' && (projectLanguages as readonly string[]).includes(value);
}

export function parseTitle(value: unknown): string {
  if (typeof value !== 'string') throw new ProjectBriefInvalid('title');
  const title = value.trim();
  if (!title || title.length > TITLE_MAX || /[\u0000-\u001f\u007f]/.test(title))
    throw new ProjectBriefInvalid('title');
  return title;
}

/** Optional fields; missing ones take the defaults (English, no target, no note). */
export function parseBriefFields(record: Record<string, unknown>): ProjectBriefInput {
  const language = record.language ?? DEFAULT_LANGUAGE;
  if (!isProjectLanguage(language)) throw new ProjectBriefInvalid('language');
  const minutes = record.targetMinutes ?? null;
  if (
    minutes !== null &&
    (typeof minutes !== 'number' ||
      !Number.isInteger(minutes) ||
      minutes < TARGET_MINUTES_MIN ||
      minutes > TARGET_MINUTES_MAX)
  )
    throw new ProjectBriefInvalid('targetMinutes');
  const rawNote = record.note ?? null;
  if (rawNote !== null && typeof rawNote !== 'string') throw new ProjectBriefInvalid('note');
  // Line breaks and tabs are fine in a note; other control characters are not.
  if (
    typeof rawNote === 'string' &&
    (rawNote.length > NOTE_MAX || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(rawNote))
  )
    throw new ProjectBriefInvalid('note');
  const note = typeof rawNote === 'string' && rawNote.trim() ? rawNote.trim() : null;
  return { language, targetMinutes: minutes, note };
}

function record(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ProjectBriefInvalid('body');
  const r = value as Record<string, unknown>;
  for (const key of Object.keys(r)) if (!allowed.includes(key)) throw new ProjectBriefInvalid(key);
  return r;
}

/** "+ Create New Video": a title and the optional basics. */
export function parseNewVideo(value: unknown): { title: string } & ProjectBriefInput {
  const r = record(value, ['title', 'language', 'targetMinutes', 'note']);
  return { title: parseTitle(r.title), ...parseBriefFields(r) };
}

/** Step 1 change: the whole set, based on the revision the editor saw. */
export function parseBriefChange(
  value: unknown,
): { title: string; expectedRevision: number } & ProjectBriefInput {
  const r = record(value, ['title', 'language', 'targetMinutes', 'note', 'expectedRevision']);
  const expected = r.expectedRevision;
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0 || expected > 1e6)
    throw new ProjectBriefInvalid('expectedRevision');
  if (!('language' in r)) throw new ProjectBriefInvalid('language');
  return { title: parseTitle(r.title), ...parseBriefFields(r), expectedRevision: expected };
}
