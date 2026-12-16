/**
 * Roadmap 138 (DEC-169): the dependency graph of a production. Every artifact names the
 * artifacts it is made from. A change invalidates exactly the artifacts downstream of it,
 * nothing upstream and nothing beside it. Before a change that forces paid regeneration
 * (LLM text, TTS audio) the editor is warned with the affected artifacts.
 *
 * `evaluateDependencies` turns facts read from the database into a state per artifact:
 * `missing`, `current` or `stale` (with the cause). Only a current render is "final": a
 * render whose inputs changed is never presented as the final version.
 */
export const DEPENDENCY_GRAPH_VERSION = 'dependency-graph-138-v1';

export const artifactKeys = [
  'topic',
  'outline',
  'script',
  'script_approval',
  'voice',
  'voice_approval',
  'media',
  'scene_plan',
  'render',
] as const;
export type ArtifactKey = (typeof artifactKeys)[number];

export type PaidKind = 'llm' | 'tts';

export type ArtifactSpec = {
  label: string;
  /** Studio step where the artifact is made (1–7). */
  step: number;
  dependsOn: readonly ArtifactKey[];
  /** Making it again costs money (shared monthly budget, 016). */
  paid: PaidKind | null;
};

export const ARTIFACTS: Record<ArtifactKey, ArtifactSpec> = {
  topic: { label: 'Topic snapshot', step: 3, dependsOn: [], paid: null },
  outline: { label: 'Outline', step: 5, dependsOn: ['topic'], paid: 'llm' },
  script: { label: 'Script', step: 5, dependsOn: ['outline'], paid: 'llm' },
  script_approval: { label: 'Script approval', step: 5, dependsOn: ['script'], paid: null },
  voice: { label: 'Narration take', step: 6, dependsOn: ['script_approval'], paid: 'tts' },
  voice_approval: { label: 'Voice approval', step: 6, dependsOn: ['voice'], paid: null },
  media: { label: 'Media selection', step: 4, dependsOn: ['script_approval'], paid: null },
  scene_plan: {
    label: 'Scene plan',
    step: 7,
    dependsOn: ['voice_approval', 'media'],
    paid: null,
  },
  render: { label: 'Render', step: 7, dependsOn: ['scene_plan'], paid: null },
};

/** Artifacts in dependency order (every artifact after all of its inputs). */
export const ARTIFACT_ORDER: readonly ArtifactKey[] = (() => {
  const out: ArtifactKey[] = [];
  const visit = (k: ArtifactKey, path: ArtifactKey[]) => {
    if (out.includes(k)) return;
    if (path.includes(k)) throw new Error('Dependency cycle at ' + k);
    for (const d of ARTIFACTS[k].dependsOn) visit(d, [...path, k]);
    out.push(k);
  };
  for (const k of artifactKeys) visit(k, []);
  return out;
})();

/** Every artifact made (directly or indirectly) from `key`, in dependency order. */
export function dependentsOf(key: ArtifactKey): ArtifactKey[] {
  const hit = new Set<ArtifactKey>([key]);
  for (const k of ARTIFACT_ORDER) if (ARTIFACTS[k].dependsOn.some((d) => hit.has(d))) hit.add(k);
  hit.delete(key);
  return ARTIFACT_ORDER.filter((k) => hit.has(k));
}

/** Changes an editor can make that ripple through the graph. */
export const changeKinds = ['topic', 'script', 'voice', 'media'] as const;
export type ChangeKind = (typeof changeKinds)[number];

const CHANGE_ROOT: Record<ChangeKind, ArtifactKey> = {
  topic: 'topic',
  script: 'script',
  voice: 'voice',
  media: 'media',
};

export type ChangeImpact = {
  change: ChangeKind;
  /** Artifacts that become stale (never the changed one's inputs). */
  invalidates: ArtifactKey[];
  /** Stale artifacts that cost money to make again. */
  paid: { key: ArtifactKey; label: string; kind: PaidKind }[];
  /** Plain warning for the confirmation dialog; null when nothing paid is affected. */
  warning: string | null;
};

const PAID_TEXT: Record<PaidKind, string> = {
  llm: 'paid text generation (LLM)',
  tts: 'paid speech synthesis (TTS)',
};

/** What a change invalidates and whether making the dependents again costs money. */
export function changeImpact(change: ChangeKind): ChangeImpact {
  const root = CHANGE_ROOT[change];
  // The changed artifact itself is made again by the editor (and may be paid as well).
  const affected = [root, ...dependentsOf(root)];
  const invalidates = dependentsOf(root);
  const paid = affected
    .filter((k) => ARTIFACTS[k].paid !== null)
    .map((k) => ({ key: k, label: ARTIFACTS[k].label, kind: ARTIFACTS[k].paid! }));
  const warning = paid.length
    ? `This change makes ${invalidates.map((k) => ARTIFACTS[k].label).join(', ')} out of date. ` +
      `Making ${paid.map((p) => p.label).join(' and ')} again uses ` +
      [...new Set(paid.map((p) => PAID_TEXT[p.kind]))].join(' and ') +
      ' from the monthly budget. Only changed parts are regenerated.'
    : null;
  return { change, invalidates, paid, warning };
}

export type ArtifactFact = {
  exists: boolean;
  /** The artifact matches its direct inputs (hash, version or approval check). */
  matchesInputs: boolean;
  /** Why it does not match (shown to the editor). */
  reasons?: string[];
  /** Short version label, e.g. "v3". */
  version?: string | null;
};

export type DependencyFacts = Record<ArtifactKey, ArtifactFact>;

export type ArtifactState = {
  key: ArtifactKey;
  label: string;
  step: number;
  version: string | null;
  status: 'missing' | 'current' | 'stale';
  /** Own reasons plus the upstream artifact that made it stale. */
  reasons: string[];
  /** The most upstream stale or missing input this state follows from. */
  cause: ArtifactKey | null;
};

export type DependencyReport = {
  version: string;
  artifacts: ArtifactState[];
  stale: ArtifactKey[];
  /** True only when a render exists and every artifact it is made from is current. */
  finalRender: boolean;
};

export function evaluateDependencies(facts: DependencyFacts): DependencyReport {
  const states = new Map<ArtifactKey, ArtifactState>();
  for (const key of ARTIFACT_ORDER) {
    const spec = ARTIFACTS[key];
    const fact = facts[key];
    const inputs = spec.dependsOn.map((d) => states.get(d)!);
    const badInput = inputs.find((s) => s.status !== 'current');
    let status: ArtifactState['status'];
    const reasons: string[] = [];
    let cause: ArtifactKey | null = null;
    if (!fact.exists) status = 'missing';
    else if (!fact.matchesInputs || badInput) {
      status = 'stale';
      if (!fact.matchesInputs) {
        reasons.push(...(fact.reasons?.length ? fact.reasons : [`${spec.label} is out of date.`]));
        cause = key;
      }
      if (badInput) {
        cause = badInput.cause ?? badInput.key;
        reasons.push(
          `Made from ${badInput.label.toLowerCase()} that is ${badInput.status === 'missing' ? 'missing' : 'out of date'}.`,
        );
      }
    } else status = 'current';
    states.set(key, {
      key,
      label: spec.label,
      step: spec.step,
      version: fact.version ?? null,
      status,
      reasons,
      cause,
    });
  }
  const artifacts = artifactKeys.map((k) => states.get(k)!);
  return {
    version: DEPENDENCY_GRAPH_VERSION,
    artifacts,
    stale: artifacts.filter((a) => a.status === 'stale').map((a) => a.key),
    finalRender: states.get('render')!.status === 'current',
  };
}
