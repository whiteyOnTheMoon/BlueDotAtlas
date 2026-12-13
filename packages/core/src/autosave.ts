// Roadmap 071: pure autosave and version rules for the studio editor.

/** Why a version of a step's notes was kept. "regenerated" is reserved for AI rewrites. */
export const stepVersionReasons = ['submitted', 'checkpoint', 'regenerated'] as const;
export type StepVersionReason = (typeof stepVersionReasons)[number];
export type StepVersion = {
  revision: number;
  notes: string;
  reason: StepVersionReason;
  savedAt: string;
};

/** At most this many versions per step; the oldest drop out first. */
export const STEP_VERSION_LIMIT = 20;

/** Parses stored versions defensively: anything malformed is dropped, newest last. */
export function parseStepVersions(value: unknown): StepVersion[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (v): v is StepVersion =>
        !!v &&
        typeof v === 'object' &&
        Number.isSafeInteger((v as StepVersion).revision) &&
        typeof (v as StepVersion).notes === 'string' &&
        (v as StepVersion).notes.length <= 4000 &&
        (stepVersionReasons as readonly string[]).includes((v as StepVersion).reason) &&
        typeof (v as StepVersion).savedAt === 'string' &&
        !Number.isNaN(Date.parse((v as StepVersion).savedAt)),
    )
    .map(({ revision, notes, reason, savedAt }) => ({ revision, notes, reason, savedAt }))
    .slice(-STEP_VERSION_LIMIT);
}

/**
 * Adds a version unless the newest one already holds the same notes for the same reason.
 * Returns null when nothing changes, so callers can stay idempotent.
 */
export function appendStepVersion(
  versions: readonly StepVersion[],
  entry: StepVersion,
): StepVersion[] | null {
  const latest = versions.at(-1);
  if (latest && latest.notes === entry.notes && latest.reason === entry.reason) return null;
  return [...versions, entry].slice(-STEP_VERSION_LIMIT);
}

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'error' | 'conflict' | 'readonly';

/** One label per state; the studio header and the editor use the same wording. */
export function saveState(s: {
  readonly: boolean;
  conflict: boolean;
  failed: boolean;
  saving: boolean;
  dirty: boolean;
}): SaveState {
  if (s.readonly) return 'readonly';
  if (s.conflict) return 'conflict';
  if (s.failed) return 'error';
  if (s.saving) return 'saving';
  if (s.dirty) return 'unsaved';
  return 'saved';
}

export const saveStateLabels: Record<SaveState, string> = {
  saved: 'All changes saved',
  saving: 'Saving…',
  unsaved: 'Unsaved changes · saving shortly',
  error: 'Not saved · save failed',
  conflict: 'Not saved · changed in another tab',
  readonly: 'Read-only project',
};

/** Navigation away is safe only when nothing local could be lost. */
export const canLeaveWithoutLoss = (state: SaveState) => state === 'saved' || state === 'readonly';
