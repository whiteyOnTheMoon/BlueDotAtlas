/**
 * Roadmap 129: VoiceApproval and TimelineUpdate. A narration take becomes the narration of
 * the film only through an explicit, versioned approval. Approval is refused while the take
 * is unfinished, made from another script version, marked for recheck, or has audio
 * problems. Subtitle problems are notes, not blockers (139, DEC-178): the subtitles are a
 * separate file for the upload and are not part of the rendered film. Each approval stores the scene timeline; compared with the previous
 * approved timeline, scenes whose duration changed are marked for review (their visuals were
 * cut to the old length). The renderer reads only the approval that is current.
 */

export const VOICE_APPROVAL_VERSION = 'voice-approval-129-v1';
/** Scene length change (s) from which dependent visuals must be checked again. */
export const SCENE_DURATION_TOLERANCE = 0.25;

export type ApprovalBlocker = {
  code:
    | 'take_not_finished'
    | 'script_not_approved'
    | 'script_changed'
    | 'voice_recheck'
    | 'audio_qa_missing'
    | 'audio_qa_issues';
  message: string;
};

/** Points worth a look that do not stop the approval (139, DEC-178). */
export function voiceApprovalNotes(input: { subtitles: { issues: number } | null }) {
  return input.subtitles?.issues
    ? [
        {
          code: 'subtitle_issues' as const,
          message: `The subtitles have ${input.subtitles.issues} ${input.subtitles.issues === 1 ? 'readability problem' : 'readability problems'} (subtitle file only; the film is not affected).`,
        },
      ]
    : [];
}

export function voiceApprovalBlockers(input: {
  take: { status: string; scriptVersion: number };
  script: { version: number | null; approved: boolean };
  dependency: { status: 'current' | 'recheck'; reasons: string[] } | null;
  audioQa: { issues: number } | null;
  subtitles: { issues: number } | null;
}): ApprovalBlocker[] {
  const b: ApprovalBlocker[] = [];
  if (input.take.status !== 'succeeded')
    b.push({ code: 'take_not_finished', message: 'The take is not finished.' });
  if (!input.script.approved)
    b.push({ code: 'script_not_approved', message: 'The current script version is not approved.' });
  if (input.script.version !== input.take.scriptVersion)
    b.push({
      code: 'script_changed',
      message: `The take speaks script v${input.take.scriptVersion}; the current script is v${input.script.version ?? '–'}.`,
    });
  if (input.dependency?.status === 'recheck')
    b.push({
      code: 'voice_recheck',
      message: 'The narration needs a new take: ' + input.dependency.reasons.join('; '),
    });
  if (input.take.status === 'succeeded') {
    if (!input.audioQa)
      b.push({ code: 'audio_qa_missing', message: 'The audio has not been checked yet.' });
    else if (input.audioQa.issues)
      b.push({
        code: 'audio_qa_issues',
        message: `Audio QA found ${input.audioQa.issues} ${input.audioQa.issues === 1 ? 'problem' : 'problems'}.`,
      });
  }
  return b;
}

export type TimelineSection = { sectionId: string; start: number; end: number };

export type TimelineChange = {
  sectionId: string;
  before: number | null;
  after: number | null;
  /** Change of the scene's duration in seconds (after − before). */
  delta: number | null;
  /** Change of the scene's start in the film. */
  shift: number | null;
  status: 'unchanged' | 'changed' | 'new' | 'removed';
};

export type TimelineUpdate = {
  first: boolean;
  changes: TimelineChange[];
  /** Scenes whose duration changed: their visuals must be checked again. */
  recheckSections: string[];
  durationBefore: number | null;
  durationAfter: number;
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Compares the new timeline with the previously approved one. */
export function timelineUpdate(
  previous: { sections: TimelineSection[]; durationSeconds: number } | null,
  next: { sections: TimelineSection[]; durationSeconds: number },
  tolerance: number = SCENE_DURATION_TOLERANCE,
): TimelineUpdate {
  const before = new Map((previous?.sections ?? []).map((s) => [s.sectionId, s]));
  const changes: TimelineChange[] = next.sections.map((s) => {
    const p = before.get(s.sectionId);
    const after = r3(s.end - s.start);
    if (!p)
      return {
        sectionId: s.sectionId,
        before: null,
        after,
        delta: null,
        shift: null,
        status: 'new',
      };
    const was = r3(p.end - p.start);
    const delta = r3(after - was);
    return {
      sectionId: s.sectionId,
      before: was,
      after,
      delta,
      shift: r3(s.start - p.start),
      status: Math.abs(delta) > tolerance ? 'changed' : 'unchanged',
    };
  });
  const present = new Set(next.sections.map((s) => s.sectionId));
  for (const p of previous?.sections ?? [])
    if (!present.has(p.sectionId))
      changes.push({
        sectionId: p.sectionId,
        before: r3(p.end - p.start),
        after: null,
        delta: null,
        shift: null,
        status: 'removed',
      });
  return {
    first: previous === null,
    changes,
    recheckSections:
      previous === null
        ? []
        : changes.filter((c) => c.status !== 'unchanged').map((c) => c.sectionId),
    durationBefore: previous ? previous.durationSeconds : null,
    durationAfter: next.durationSeconds,
  };
}
