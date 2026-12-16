/**
 * Roadmap 134: MediaWorkflow orchestration. The order of media and script work is a fixed,
 * forward-only graph:
 *
 *   topic snapshot ─▶ initial search (107) ─▶ initial pick (104, by hand)
 *         │                                        │
 *         ▼                                        ▼
 *   script (112–120, by hand) ─▶ scene search (108) ─▶ preselection (110)
 *
 * Media never feed the script: no media change can make a script stale or ask for a new one,
 * so media search ↔ script regeneration cannot loop. The automatic jobs are only the three
 * media jobs; each runs at most once per input fingerprint (attempts are recorded), so running
 * the workflow again without a change does nothing.
 */

export const MEDIA_WORKFLOW_VERSION = 'media-workflow-134-v1';

export const MEDIA_STAGES = [
  'initial_search',
  'initial_pick',
  'script',
  'scene_search',
  'preselection',
] as const;
export type MediaStage = (typeof MEDIA_STAGES)[number];

/** Jobs the orchestrator may run on its own; everything else is editorial work. */
export const MEDIA_JOBS = ['initial_search', 'scene_search', 'preselection'] as const;
export type MediaJob = (typeof MEDIA_JOBS)[number];

export type MediaNode = 'snapshot' | MediaStage;

/** The inputs of every stage. Media stages are never an input of the script. */
export const MEDIA_STAGE_INPUTS: Record<MediaStage, readonly MediaNode[]> = {
  initial_search: ['snapshot'],
  initial_pick: ['initial_search'],
  script: ['snapshot'],
  scene_search: ['script'],
  preselection: ['script', 'scene_search', 'initial_pick'],
};

/** All stages that (transitively) depend on `node`, in workflow order. */
export function dependentsOf(node: MediaNode): MediaStage[] {
  const out = new Set<MediaStage>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const stage of MEDIA_STAGES) {
      if (out.has(stage)) continue;
      if (MEDIA_STAGE_INPUTS[stage].some((i) => i === node || out.has(i as MediaStage))) {
        out.add(stage);
        grew = true;
      }
    }
  }
  return MEDIA_STAGES.filter((s) => out.has(s));
}

/** True when the graph has no cycle (every stage only depends on earlier stages). */
export function workflowIsAcyclic(): boolean {
  const seen = new Set<MediaNode>(['snapshot']);
  for (const stage of MEDIA_STAGES) {
    if (!MEDIA_STAGE_INPUTS[stage].every((i) => seen.has(i))) return false;
    seen.add(stage);
  }
  return true;
}

export type MediaWorkflowFacts = {
  locked: boolean;
  /** Latest snapshot of the selected topic. */
  snapshot: { topicKey: string; version: number } | null;
  initialSearch: { topicKey: string; snapshotVersion: number; version: number } | null;
  approvedMedia: number;
  /** Fingerprint of the approved project media (ids), for the preselection. */
  mediaFingerprint: string;
  script: {
    latestVersion: number | null;
    approved: { version: number; hash: string } | null;
  };
  sceneSearch: { scriptVersion: number; scriptHash: string; version: number } | null;
  selection: { scriptVersion: number; scriptHash: string; version: number } | null;
  /** Input fingerprints already attempted by the orchestrator, per job (latest last). */
  attempts: Partial<Record<MediaJob, string[]>>;
};

export type StageState = 'done' | 'due' | 'stale' | 'waiting' | 'manual' | 'attempted';

export type StageReport = {
  stage: MediaStage;
  state: StageState;
  automatic: boolean;
  fingerprint: string | null;
  text: string;
};

export type MediaWorkflowReport = {
  version: typeof MEDIA_WORKFLOW_VERSION;
  stages: StageReport[];
  /** The automatic jobs to run now, in graph order. Never a script job. */
  jobs: MediaJob[];
};

const fp = {
  initial_search: (f: MediaWorkflowFacts) =>
    f.snapshot ? `${f.snapshot.topicKey}:${f.snapshot.version}` : null,
  scene_search: (f: MediaWorkflowFacts) =>
    f.script.approved ? `${f.script.approved.version}:${f.script.approved.hash}` : null,
  preselection: (f: MediaWorkflowFacts) =>
    f.script.approved
      ? `${f.script.approved.version}:${f.script.approved.hash}:${f.mediaFingerprint}`
      : null,
};

/**
 * Where the media work of a project stands and which automatic jobs are due. A job whose
 * input fingerprint was already attempted is reported as `attempted`, never due again, so a
 * failing provider or an empty search cannot be retried in a loop.
 */
export function mediaWorkflow(f: MediaWorkflowFacts): MediaWorkflowReport {
  const stages: StageReport[] = [];
  const tried = (job: MediaJob, print: string) => (f.attempts[job] ?? []).includes(print);
  const auto = (
    job: MediaJob,
    print: string,
    pending: 'due' | 'stale',
    text: string,
  ): StageReport =>
    tried(job, print)
      ? {
          stage: job,
          state: 'attempted',
          automatic: true,
          fingerprint: print,
          text: 'Already run for this input without a usable result; run it by hand if needed.',
        }
      : { stage: job, state: pending, automatic: true, fingerprint: print, text };

  // 1. Initial search from the topic snapshot.
  const s1 = fp.initial_search(f);
  if (!s1)
    stages.push({
      stage: 'initial_search',
      state: 'waiting',
      automatic: true,
      fingerprint: null,
      text: 'Select a topic in step 3 first.',
    });
  else if (!f.initialSearch)
    stages.push(auto('initial_search', s1, 'due', 'First media search from the topic snapshot.'));
  else if (
    f.initialSearch.topicKey !== f.snapshot!.topicKey ||
    f.initialSearch.snapshotVersion !== f.snapshot!.version
  )
    stages.push(
      auto('initial_search', s1, 'stale', 'The topic snapshot is newer than the last search.'),
    );
  else
    stages.push({
      stage: 'initial_search',
      state: 'done',
      automatic: true,
      fingerprint: s1,
      text: `Search version ${f.initialSearch.version} matches snapshot ${f.snapshot!.version}.`,
    });

  // 2. Initial pick: the editor adds suggestions to the project (never automatic).
  stages.push(
    f.approvedMedia > 0
      ? {
          stage: 'initial_pick',
          state: 'done',
          automatic: false,
          fingerprint: f.mediaFingerprint,
          text: `${f.approvedMedia} medi${f.approvedMedia === 1 ? 'um' : 'a'} approved for the project.`,
        }
      : {
          stage: 'initial_pick',
          state: stages[0]!.state === 'done' ? 'manual' : 'waiting',
          automatic: false,
          fingerprint: null,
          text: 'Add and approve suggested media for this project in step 4.',
        },
  );

  // 3. Script: editorial work in step 5, never started by the media workflow.
  const sc = f.script;
  stages.push(
    sc.approved
      ? {
          stage: 'script',
          state: 'done',
          automatic: false,
          fingerprint: fp.scene_search(f),
          text: `Script version ${sc.approved.version} approved.`,
        }
      : {
          stage: 'script',
          state: f.snapshot ? 'manual' : 'waiting',
          automatic: false,
          fingerprint: null,
          text:
            sc.latestVersion === null
              ? 'Write the script in step 5. Media never trigger a script.'
              : `Approve script version ${sc.latestVersion} in step 5. Media never trigger a script.`,
        },
  );

  // 4. Scene search for the approved script.
  const s4 = fp.scene_search(f);
  let sceneDone = false;
  if (!s4)
    stages.push({
      stage: 'scene_search',
      state: 'waiting',
      automatic: true,
      fingerprint: null,
      text: 'Waits for an approved script.',
    });
  else if (!f.sceneSearch)
    stages.push(auto('scene_search', s4, 'due', 'Scene search for the approved script.'));
  else if (
    f.sceneSearch.scriptVersion !== sc.approved!.version ||
    f.sceneSearch.scriptHash !== sc.approved!.hash
  )
    stages.push(
      auto('scene_search', s4, 'stale', 'The approved script changed since the scene search.'),
    );
  else {
    sceneDone = true;
    stages.push({
      stage: 'scene_search',
      state: 'done',
      automatic: true,
      fingerprint: s4,
      text: `Scene search version ${f.sceneSearch.version} matches script ${sc.approved!.version}.`,
    });
  }

  // 5. Preselection per scene (110): after the scene search; reruns for a changed script or
  //    changed project media, never overwriting confirmed or hand-picked scenes (110).
  const s5 = fp.preselection(f);
  const lastPre = (f.attempts.preselection ?? []).at(-1);
  if (!s5 || !sceneDone)
    stages.push({
      stage: 'preselection',
      state: 'waiting',
      automatic: true,
      fingerprint: s5,
      text: 'Waits for the scene search of the approved script.',
    });
  else if (!f.selection)
    stages.push(auto('preselection', s5, 'due', 'First preselection per scene.'));
  else if (
    f.selection.scriptVersion !== sc.approved!.version ||
    f.selection.scriptHash !== sc.approved!.hash
  )
    stages.push(
      auto('preselection', s5, 'stale', 'The approved script changed since the selection.'),
    );
  else if (lastPre !== undefined && lastPre !== s5)
    stages.push(
      auto('preselection', s5, 'stale', 'Project media changed since the last preselection.'),
    );
  else
    stages.push({
      stage: 'preselection',
      state: 'done',
      automatic: true,
      fingerprint: s5,
      text: `Selection version ${f.selection.version} matches script ${sc.approved!.version}.`,
    });

  const jobs = f.locked
    ? []
    : stages
        .filter((s) => s.automatic && (s.state === 'due' || s.state === 'stale'))
        .map((s) => s.stage as MediaJob);
  return { version: MEDIA_WORKFLOW_VERSION, stages, jobs };
}
