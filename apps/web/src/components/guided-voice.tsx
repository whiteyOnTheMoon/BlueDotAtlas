'use client';

import { useCallback, useEffect, useState } from 'react';
import { VoiceStudio } from './voice-studio';

/**
 * Roadmap 159 (DEC-184): wizard step 6, the voice. Pick a voice, "Create narration" speaks
 * the approved script in short steps (unchanged segments are reused), the editor listens to
 * the whole take and approves it once. "Generate video →" then starts the video in step 7.
 * Paid voice output above the approval line asks for the cost first. Blockers (audio QA,
 * outdated script) are named; Voice Studio stays below for details.
 */

type Voice = { id: string; label: string };
type Preset = {
  id: string;
  label: string;
  description: string;
  style: string;
  speed: number;
  voice: Voice;
  languages: string[];
};
type Take = {
  id: string;
  scriptVersion: number;
  voiceId: string;
  status: 'running' | 'succeeded' | 'failed';
  totalSegments: number;
  reusedSegments: number;
  generatedSegments: number;
  costEur: number;
};
type Approval = {
  status: 'current' | 'stale' | 'none';
  latest: { version: number; decision: string } | null;
  approval: { takeId: string; version: number; durationSeconds: number } | null;
  candidate: {
    take: { id: string; status: string };
    blockers: { code: string; message: string }[];
    notes?: { code: string; message: string }[];
  } | null;
};
type State = {
  presets: Preset[];
  supportsStyle: boolean;
  providerProblem: string | null;
  scriptApproved: boolean;
  take: Take | null;
  approval: Approval | null;
};

async function call(path: string, method = 'GET', body?: unknown) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  }).catch(() => null);
  const json = (await res?.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res?.status ?? 0, body: json };
}
const problemOf = (body: Record<string, unknown> | null) =>
  (body?.error as { code?: string; message?: string } | undefined) ?? {};
const TRANSIENT = new Set([
  'tts_rate_limited',
  'tts_timeout',
  'tts_unreachable',
  'tts_upstream_error',
  'tts_no_audio',
]);
const RETRY_WAIT_SECONDS = [20, 45, 90];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

export function GuidedVoice({
  projectId,
  readonly,
  onApproved,
  onNext,
}: {
  projectId: string;
  readonly: boolean;
  onApproved: () => Promise<void>;
  onNext: () => void;
}) {
  const base = '/api/v1/projects/' + projectId + '/voice';
  const [state, setState] = useState<State | null>(null);
  const [presetId, setPresetId] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [costApproval, setCostApproval] = useState<number | null>(null);
  const [detailsKey, setDetailsKey] = useState(0);

  const load = useCallback(async () => {
    const [p, n, a] = await Promise.all([
      call(base + '/previews'),
      call(base + '/narration'),
      call(base + '/approval'),
    ]);
    const provider = p.body?.provider as
      { status: string; message?: string; supportsStyle: boolean } | undefined;
    const presets = (p.body?.available as Preset[] | undefined) ?? [];
    setState({
      presets,
      supportsStyle: !!provider?.supportsStyle,
      providerProblem:
        p.status !== 200
          ? 'The voice settings could not be loaded.'
          : provider && provider.status !== 'ready'
            ? (provider.message ?? 'The voice provider is not configured.')
            : null,
      scriptApproved: !!(n.body?.script as { approved?: boolean } | undefined)?.approved,
      take: (n.body?.latest as Take | null | undefined) ?? null,
      approval: a.status === 200 ? (a.body as Approval) : null,
    });
    setPresetId((current) => current || presets[0]?.id || '');
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runTake(take: Take) {
    let current = take;
    let retry = 0;
    while (current.status !== 'succeeded') {
      const r = await call(`${base}/narration/takes/${current.id}/run`, 'POST', {});
      if (r.status !== 200) {
        const p = problemOf(r.body);
        const transient = TRANSIENT.has(p.code ?? '') || [0, 502, 503, 504, 524].includes(r.status);
        if (transient && retry < RETRY_WAIT_SECONDS.length) {
          const seconds = RETRY_WAIT_SECONDS[retry++]!;
          setNotice(
            `${p.message ?? 'The voice provider did not answer.'} Trying again in ${seconds} s…`,
          );
          await wait(seconds * 1000);
          continue;
        }
        setNotice(
          `${p.message ?? 'The narration stopped.'} Click “Create narration” again; finished segments are kept.`,
        );
        return false;
      }
      retry = 0;
      current = (r.body as { take: Take }).take;
      setNotice(
        `Speaking segment ${current.reusedSegments + current.generatedSegments} of ${current.totalSegments}…`,
      );
    }
    setNotice(
      `Narration ready: ${current.generatedSegments} new, ${current.reusedSegments} reused (${current.costEur.toFixed(4)} EUR).`,
    );
    return true;
  }

  async function create(approvedMaxEur?: number) {
    const preset = state?.presets.find((p) => p.id === presetId);
    if (!preset) return;
    setBusy('create');
    setNotice('');
    setCostApproval(null);
    try {
      // A stopped take of the same voice continues where it ended.
      const old = state?.take;
      if (old && old.status !== 'succeeded' && old.voiceId === preset.voice.id) {
        await runTake({ ...old, status: 'running' });
        return;
      }
      const r = await call(base + '/narration', 'POST', {
        presetId: preset.id,
        voiceId: preset.voice.id,
        language: preset.languages[0] ?? 'en',
        speed: preset.speed,
        ...(state?.supportsStyle ? { style: preset.style } : {}),
        ...(approvedMaxEur ? { approvedMaxEur } : {}),
      });
      if (r.status === 201) {
        await runTake((r.body as { take: Take }).take);
        return;
      }
      const p = problemOf(r.body);
      setNotice(p.message ?? 'The narration could not start.');
      const estimate = /estimated at ([\d.]+) EUR/.exec(p.message ?? '');
      if (p.code === 'tts_approval_required' && estimate)
        setCostApproval(Math.ceil(Number(estimate[1]) * 100) / 100);
    } finally {
      setBusy('');
      setDetailsKey((k) => k + 1);
      await load();
    }
  }

  async function approve() {
    const cand = state?.approval?.candidate;
    if (!cand) return;
    setBusy('approve');
    setNotice('');
    const r = await call(base + '/approval', 'POST', {
      takeId: cand.take.id,
      decision: 'approved',
      expectedVersion: state?.approval?.latest?.version ?? 0,
    });
    setBusy('');
    if (r.status !== 201) setNotice(problemOf(r.body).message ?? 'The approval failed.');
    setDetailsKey((k) => k + 1);
    await load();
    await onApproved();
  }

  if (!state)
    return (
      <p role="status" className="loading">
        Loading the voice…
      </p>
    );
  if (!state.scriptApproved)
    return <p>Approve the script first (step 4); the narration speaks it.</p>;

  const take = state.take;
  const approval = state.approval;
  const approved =
    approval?.status === 'current' &&
    approval.latest?.decision === 'approved' &&
    !!approval.approval;
  const cand = approval?.candidate ?? null;
  const blockers = cand?.blockers ?? [];
  const listenTo = approved
    ? approval!.approval!.takeId
    : take?.status === 'succeeded'
      ? take.id
      : null;
  const preset = state.presets.find((p) => p.id === presetId);

  return (
    <>
      <p className="muted">
        Choose a voice and click “Create narration”: the whole script is spoken, unchanged parts are
        reused. Listen to it and approve it once. Costs a few cents (Gemini).
      </p>
      {state.providerProblem ? (
        <p role="alert" className="form-error">
          {state.providerProblem}
        </p>
      ) : null}
      {!readonly && !approved ? (
        <div className="guided-voice-choice">
          <label htmlFor="guided-voice">Voice</label>
          <select
            id="guided-voice"
            value={presetId}
            onChange={(e) => setPresetId(e.target.value)}
            disabled={!!busy}
            data-voice-preset
          >
            {state.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} ({p.voice.label})
              </option>
            ))}
          </select>
          {preset ? <p className="muted">{preset.description}</p> : null}
          <div className="guided-actions">
            <button
              type="button"
              className={listenTo ? 'button button-secondary' : 'button button-primary'}
              disabled={!!busy || !preset || !!state.providerProblem}
              aria-busy={busy === 'create'}
              onClick={() => void create()}
              data-create-narration
            >
              {busy === 'create'
                ? 'Speaking…'
                : listenTo
                  ? 'Create the narration again'
                  : 'Create narration'}
            </button>
            {costApproval ? (
              <button
                type="button"
                className="button button-secondary"
                disabled={!!busy}
                onClick={() => void create(costApproval)}
                data-narration-cost
              >
                Approve up to {costApproval.toFixed(2)} EUR and start
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {notice ? (
        <p role="status" aria-live="polite" data-guided-voice-notice>
          {notice}
        </p>
      ) : null}
      {listenTo && busy !== 'create' ? (
        <div
          className="guided-result"
          data-guided-voice={listenTo}
          data-voice-approved={String(approved)}
          data-voice-blockers={blockers.length}
        >
          <p>
            <strong>
              Narration
              {approved
                ? ` v${approval!.approval!.version} · ${clock(approval!.approval!.durationSeconds)} min · approved`
                : ''}
            </strong>
          </p>
          <audio
            controls
            preload="none"
            src={`${base}/narration/takes/${listenTo}/audio.wav`}
            aria-label="Listen to the narration"
          />
          {!approved && blockers.length ? (
            <ul className="handoff-issues" aria-label="Before approval" data-voice-blocked>
              {blockers.map((b) => (
                <li key={b.code} data-level="error">
                  {b.message}
                </li>
              ))}
            </ul>
          ) : null}
          {!approved && cand?.notes?.length ? (
            <ul className="handoff-issues" aria-label="Worth a listen" data-voice-notes>
              {cand.notes.map((n) => (
                <li key={n.code} data-level="warning" data-voice-note={n.code}>
                  {n.message}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="guided-actions">
            {approved ? (
              <button
                type="button"
                className="button button-primary"
                onClick={onNext}
                data-voice-next
              >
                Generate video →
              </button>
            ) : !readonly && cand ? (
              <button
                type="button"
                className="button button-primary"
                disabled={!!busy || blockers.length > 0}
                aria-busy={busy === 'approve'}
                onClick={() => void approve()}
                data-approve-voice
              >
                {busy === 'approve' ? 'Approving…' : 'Approve voice'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <details className="guided-details" open={(!approved && blockers.length > 0) || undefined}>
        <summary>Voice details (samples, pronunciation, audio check)</summary>
        <VoiceStudio key={detailsKey} projectId={projectId} readonly={readonly} />
      </details>
    </>
  );
}
