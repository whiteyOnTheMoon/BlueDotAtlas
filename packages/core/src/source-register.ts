/**
 * Roadmap 132 (DEC-163): the shared source register as one production sees it. Sources are
 * configured once for every video (076); each configuration change is a revision (trigger on
 * news_sources). When a topic snapshot is frozen (095), the active register is frozen with it,
 * so a later change in the register never changes what an existing snapshot was built from.
 * Pure functions: the database reads the rows and computes the hash.
 */
export const SOURCE_REGISTER_VERSION = 'source-register-132-v1';

export type RegisterSource = {
  sourceId: string;
  revision: number;
  name: string;
  kind: string;
  baseUrl: string;
};

export type RegisterChange = {
  kind: 'added' | 'removed' | 'changed';
  sourceId: string;
  name: string;
  fromRevision: number | null;
  toRevision: number | null;
};

/** Stable order (by id) so equal registers hash equally. */
export function sortRegister(sources: readonly RegisterSource[]): RegisterSource[] {
  return [...sources]
    .map((s) => ({
      sourceId: s.sourceId,
      revision: s.revision,
      name: s.name,
      kind: s.kind,
      baseUrl: s.baseUrl,
    }))
    .sort((a, b) => (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0));
}

/** What changed in the live register since the frozen one. */
export function registerChanges(
  frozen: readonly RegisterSource[],
  live: readonly RegisterSource[],
): RegisterChange[] {
  const before = new Map(frozen.map((s) => [s.sourceId, s]));
  const now = new Map(live.map((s) => [s.sourceId, s]));
  const out: RegisterChange[] = [];
  for (const s of sortRegister(live)) {
    const old = before.get(s.sourceId);
    if (!old)
      out.push({
        kind: 'added',
        sourceId: s.sourceId,
        name: s.name,
        fromRevision: null,
        toRevision: s.revision,
      });
    else if (old.revision !== s.revision)
      out.push({
        kind: 'changed',
        sourceId: s.sourceId,
        name: s.name,
        fromRevision: old.revision,
        toRevision: s.revision,
      });
  }
  for (const s of sortRegister(frozen))
    if (!now.has(s.sourceId))
      out.push({
        kind: 'removed',
        sourceId: s.sourceId,
        name: s.name,
        fromRevision: s.revision,
        toRevision: null,
      });
  return out;
}

export const CHANGE_TEXT: Record<RegisterChange['kind'], string> = {
  added: 'activated or added since',
  removed: 'deactivated or removed since',
  changed: 'configuration changed since',
};
