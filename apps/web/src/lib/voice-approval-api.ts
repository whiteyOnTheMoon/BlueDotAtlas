import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import {
  approvedNarration,
  getNarrationTake,
  latestAudioQaReport,
  listNarrationTakes,
  recordVoiceApproval,
  scriptApprovalState,
  VoiceApprovalConflict,
  voiceApprovalState,
  type NarrationTakeDto,
} from '@bluedotatlas/db/api';
import { canonicalJson } from '@bluedotatlas/core/topic-snapshot';
import {
  timelineUpdate,
  voiceApprovalBlockers,
  voiceApprovalNotes,
  type TimelineSection,
} from '@bluedotatlas/core/voice-approval';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { takeTiming } from './narration-api';
import { jsonBody } from './sources-api';
import { projectId } from './voice-api';

/**
 * Roadmap 129: VoiceApproval + TimelineUpdate. The operator approves one finished take as
 * the film's narration (versioned, append-only). Approval is refused while the take has
 * audio or subtitle problems or does not match the approved script. The approved timeline is
 * compared with the previous one; scenes whose length changed are marked for review. The
 * renderer reads narration only through `GET …/voice/approved-narration`.
 */
type Connection = Parameters<Parameters<typeof databaseAction>[0]>[0];

const hashOf = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex');

async function blockersFor(connection: Connection, id: string, take: NarrationTakeDto) {
  const script = await scriptApprovalState(connection, id);
  const dependency =
    script.dependencies.find((d) => d.kind === 'voice' && d.refId === 'take-' + take.id) ?? null;
  const audioQa = await latestAudioQaReport(connection, id, take.id);
  const timing =
    take.status === 'succeeded'
      ? await takeTiming(connection, id, take.id, take.scriptVersion)
      : null;
  const blockers = voiceApprovalBlockers({
    take,
    script: {
      version: script.latest?.version ?? null,
      approved: script.approval?.approved === true,
    },
    dependency: dependency ? { status: dependency.status, reasons: dependency.reasons } : null,
    audioQa,
    subtitles: timing ? timing.qa.summary : null,
  });
  const notes = voiceApprovalNotes({
    subtitles: timing ? timing.qa.summary : null,
    audioQa,
    finished: take.status === 'succeeded',
  });
  return { blockers, notes, timing };
}

const takeSummary = (t: NarrationTakeDto) => ({
  id: t.id,
  scriptVersion: t.scriptVersion,
  presetId: t.presetId,
  voiceId: t.voiceId,
  language: t.language,
  speed: t.speed,
  status: t.status,
  createdAt: t.createdAt,
});

export async function readVoiceApprovalRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = projectId((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    const state = await voiceApprovalState(connection, id);
    const latestTake = (await listNarrationTakes(connection, id))[0];
    const take = latestTake ? await getNarrationTake(connection, id, latestTake.id) : null;
    const candidate = take
      ? await (async () => {
          const { blockers, notes } = await blockersFor(connection, id, take);
          return { take: takeSummary(take), blockers, notes };
        })()
      : null;
    return result({ ...state, candidate });
  });
}

export async function decideVoiceApprovalRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const allowed = new Set(['takeId', 'decision', 'expectedVersion', 'note']);
  const extra = Object.keys(json).find((k) => !allowed.has(k));
  if (extra) return problem(400, 'invalid_input', 'Unknown field: ' + extra, extra);
  const takeId = typeof json.takeId === 'string' ? projectId(json.takeId) : null;
  if (!takeId) return problem(400, 'invalid_input', 'takeId must be a take identifier', 'takeId');
  if (json.decision !== 'approved' && json.decision !== 'revoked')
    return problem(400, 'invalid_input', 'decision must be approved or revoked', 'decision');
  const decision = json.decision;
  const expectedVersion = json.expectedVersion;
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isInteger(expectedVersion) ||
    expectedVersion < 0
  )
    return problem(
      400,
      'invalid_input',
      'expectedVersion must be a whole number',
      'expectedVersion',
    );
  if (json.note !== undefined && (typeof json.note !== 'string' || json.note.length > 500))
    return problem(400, 'invalid_input', 'note must be text up to 500 characters', 'note');
  const note = typeof json.note === 'string' && json.note.trim() ? json.note.trim() : null;
  const id = projectId((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    const take = await getNarrationTake(connection, id, takeId);
    if (!take) return problem(404, 'not_found', 'Resource not found');
    const state = await voiceApprovalState(connection, id);
    try {
      if (decision === 'revoked') {
        const current = state.latest;
        if (!current || current.decision !== 'approved' || current.takeId !== takeId)
          return problem(409, 'not_approved', 'This take is not the approved narration', 'takeId');
        const approval = await recordVoiceApproval(connection, {
          projectId: id,
          expectedVersion,
          takeId,
          decision,
          scriptVersion: current.scriptVersion,
          timingVersion: current.timingVersion,
          timingHash: current.timingHash,
          durationSeconds: current.durationSeconds,
          timeline: current.timeline,
          timelineUpdate: null,
          note,
        });
        return result({ approval, state: await voiceApprovalState(connection, id) }, 201);
      }
      if (state.status === 'current' && state.approval?.takeId === takeId)
        return problem(409, 'already_approved', 'This take is already the approved narration');
      const { blockers, timing } = await blockersFor(connection, id, take);
      if (blockers.length || !timing)
        return result(
          {
            error: {
              code: 'voice_not_ready',
              message:
                'The narration cannot be approved: ' + blockers.map((b) => b.message).join(' '),
              details: { blockers },
            },
          },
          409,
        );
      const previous = state.history.find((h) => h.decision === 'approved') ?? null;
      const prevTimeline = previous
        ? (previous.timeline as { sections: TimelineSection[]; durationSeconds: number })
        : null;
      const timeline = {
        version: timing.timing.version,
        durationSeconds: timing.timing.durationSeconds,
        sections: timing.timing.sections,
      };
      const update = timelineUpdate(prevTimeline, timeline);
      const approval = await recordVoiceApproval(connection, {
        projectId: id,
        expectedVersion,
        takeId,
        decision,
        scriptVersion: take.scriptVersion,
        timingVersion: timing.timing.version,
        timingHash: hashOf(timing.timing),
        durationSeconds: timing.timing.durationSeconds,
        timeline,
        timelineUpdate: { ...update, previousVersion: previous?.version ?? null },
        note,
      });
      return result({ approval, state: await voiceApprovalState(connection, id) }, 201);
    } catch (error) {
      if (error instanceof VoiceApprovalConflict)
        return problem(409, 'approval_conflict', error.message, 'expectedVersion');
      throw error;
    }
  });
}

/** The renderer's input: the approved narration while its approval is current. */
export async function readApprovedNarrationRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = projectId((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    const found = await approvedNarration(connection, id);
    if (!found.narration)
      return result(
        {
          error: {
            code: 'no_approved_narration',
            message: 'There is no current approved narration: ' + found.reasons.join('; '),
            details: { reasons: found.reasons },
          },
        },
        409,
      );
    const { approval, take } = found.narration;
    const timing = await takeTiming(connection, id, take.id, take.scriptVersion);
    if (hashOf(timing.timing) !== approval.timingHash)
      return problem(
        409,
        'timing_changed',
        'The timing differs from the approved timing; approve the narration again',
      );
    const qa = await latestAudioQaReport(connection, id, take.id);
    const gains = (
      (qa?.report as { segments?: { segmentId: string; gainDb: number }[] } | undefined)
        ?.segments ?? []
    ).map((s) => ({ segmentId: s.segmentId, gainDb: s.gainDb }));
    const base = `/api/v1/projects/${id}/voice/narration/takes/${take.id}`;
    return result({
      approval: {
        id: approval.id,
        version: approval.version,
        takeId: approval.takeId,
        scriptVersion: approval.scriptVersion,
        timingHash: approval.timingHash,
        timelineUpdate: approval.timelineUpdate,
        createdAt: approval.createdAt,
      },
      take: { ...takeSummary(take), provider: take.provider, model: take.model },
      audio: { url: base + '/audio.wav', sampleRate: timing.timing.sampleRate, gains },
      subtitles: { vtt: base + '/subtitles.vtt', srt: base + '/subtitles.srt' },
      timing: timing.timing,
    });
  });
}

export function rejectVoiceApprovalMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectApprovedNarrationMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
