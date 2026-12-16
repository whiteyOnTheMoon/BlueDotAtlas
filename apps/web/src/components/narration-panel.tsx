'use client';

import { useCallback, useEffect, useState } from 'react';
import { NarrationTiming } from './narration-timing';
import { VoiceApprovalPanel } from './voice-approval';

/**
 * Roadmap 126: narration takes in Voice Studio. A take speaks every segment of the approved
 * script with the chosen voice; existing segment audio is reused, so after an edit only the
 * changed segments are generated. The studio runs the take in short steps until it is done.
 */
type Segment = {
  id: string;
  sectionId: string;
  segmentId: string;
  position: number;
  text: string;
  status: 'pending' | 'reused' | 'generated' | 'failed';
  audioId: string | null;
  audioSeconds: number | null;
  errorCode: string | null;
};
type Take = {
  id: string;
  scriptVersion: number;
  presetId: string;
  voiceId: string;
  language: string;
  speed: number;
  status: 'running' | 'succeeded' | 'failed';
  totalSegments: number;
  reusedSegments: number;
  generatedSegments: number;
  failedSegments: number;
  estimatedCostEur: number;
  costEur: number;
  errorCode: string | null;
  createdAt: string;
  segments?: Segment[];
  qa?: Qa | null;
  dependency?: { status: 'current' | 'recheck'; reasons: string[] } | null;
};
type Finding = { severity: 'issue' | 'warning'; code: string; message: string };
type Qa = {
  issues: number;
  warnings: number;
  createdAt: string;
  report: {
    targetLufs: number;
    medianLufs: number | null;
    sampleRate: number | null;
    segments: {
      segmentId: string;
      gainDb: number;
      analysis: { integratedLufs: number | null; peakDb: number };
      findings: Finding[];
    }[];
  };
};
type State = {
  script: { version: number | null; approved: boolean };
  takes: Take[];
  latest: Take | null;
};
type Voice = { presetId: string; voiceId: string; language: string; speed: number; style?: string };

const problem = (body: unknown) =>
  (body as { error?: { code?: string; message?: string } } | null)?.error ?? {};
// Why a segment failed, in words (codes from the voice provider, 122).
const segmentError: Record<string, string> = {
  rate_limited: 'the voice provider asked to slow down (too many requests in a short time)',
  timeout: 'the voice provider did not answer in time',
  unreachable: 'the voice provider could not be reached',
  upstream_error: 'the voice provider answered with an error',
  no_audio: 'the voice provider answered without audio',
  unexpected_response: 'the voice provider answered in an unexpected format',
  blocked_content: 'the voice provider blocked this text; change the wording',
  budget_exceeded: 'the monthly AI budget is used up',
  approval_required: 'the cost needs an explicit approval',
  unauthorized: 'the voice provider refused the API key',
  script_changed: 'the script changed; start a new take',
};
// Errors that usually pass: the take waits and tries again by itself (139, DEC-174).
const TRANSIENT = new Set([
  'tts_rate_limited',
  'tts_timeout',
  'tts_unreachable',
  'tts_upstream_error',
  'tts_no_audio',
]);
const RETRY_WAIT_SECONDS = [20, 45, 90];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const statusLabel: Record<Segment['status'], string> = {
  pending: 'waiting',
  reused: 'reused',
  generated: 'new',
  failed: 'failed',
};

export function NarrationPanel({
  projectId,
  readonly,
  voice,
  canStart,
}: {
  projectId: string;
  readonly: boolean;
  voice: Voice | null;
  canStart: boolean;
}) {
  const base = '/api/v1/projects/' + projectId + '/voice/narration';
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [approval, setApproval] = useState<number | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(base, { credentials: 'same-origin', cache: 'no-store' });
    if (r.status === 200) setState((await r.json()) as State);
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  const post = async (path: string, body: unknown) => {
    const r = await fetch(base + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: (await r.json().catch(() => null)) as unknown };
  };

  async function runTake(take: Take) {
    let current = take;
    let retry = 0;
    while (current.status !== 'succeeded') {
      const r = await post('/takes/' + current.id + '/run', {});
      if (r.status !== 200) {
        const p = problem(r.body);
        // A gateway timeout or no answer counts as transient too; the next step continues.
        const transient = TRANSIENT.has(p.code ?? '') || [0, 502, 503, 504, 524].includes(r.status);
        if (transient && retry < RETRY_WAIT_SECONDS.length) {
          const seconds = RETRY_WAIT_SECONDS[retry++]!;
          setNotice(
            `${p.message ?? 'The voice provider did not answer.'} Trying again in ${seconds} s (attempt ${retry} of ${RETRY_WAIT_SECONDS.length})…`,
          );
          await load();
          await wait(seconds * 1000);
          continue;
        }
        setNotice(
          `${p.message ?? 'The take stopped.'}${p.code ? ' (' + p.code + ')' : ''} Use “Resume take” to continue; finished segments are kept.`,
        );
        return;
      }
      retry = 0;
      current = (r.body as { take: Take }).take;
      setNotice(
        `Narration ${current.reusedSegments + current.generatedSegments} of ${current.totalSegments} segments…`,
      );
      setState((s) => (s ? { ...s, latest: { ...current, dependency: null } } : s));
    }
    setNotice(
      `Narration ready: ${current.generatedSegments} new, ${current.reusedSegments} reused (${current.costEur.toFixed(4)} EUR).`,
    );
  }

  async function start(approvedMaxEur?: number) {
    if (!voice) return;
    setBusy(true);
    setNotice('');
    setApproval(null);
    const r = await post('', { ...voice, ...(approvedMaxEur ? { approvedMaxEur } : {}) });
    if (r.status === 201) {
      const take = (r.body as { take: Take }).take;
      await runTake(take);
    } else {
      const p = problem(r.body);
      setNotice(p.message ?? 'The take could not start.');
      const estimate = /estimated at ([\d.]+) EUR/.exec(p.message ?? '');
      if (p.code === 'tts_approval_required' && estimate)
        setApproval(Math.ceil(Number(estimate[1]) * 100) / 100);
    }
    setBusy(false);
    await load();
  }

  async function recheck(take: Take) {
    setBusy(true);
    const r = await post('/takes/' + take.id + '/qa', {});
    setBusy(false);
    setNotice(r.status === 201 ? 'Audio checked again.' : (problem(r.body).message ?? 'Failed.'));
    await load();
  }

  // The click detector is a heuristic: after listening, a person may confirm the segment as
  // clean (139, DEC-175). The confirmation holds while the segment's audio stays the same.
  async function confirmClicks(take: Take, segmentId: string) {
    setBusy(true);
    const r = await post('/takes/' + take.id + '/qa', { confirmClicks: [segmentId] });
    setBusy(false);
    setNotice(
      r.status === 201
        ? 'Confirmed as clean after listening.'
        : (problem(r.body).message ?? 'Failed.'),
    );
    await load();
  }

  async function resume(take: Take) {
    setBusy(true);
    await runTake({ ...take, status: 'running' });
    setBusy(false);
    await load();
  }

  if (!state) return null;
  const take = state.latest;
  const qa = take?.qa ?? null;
  const qaOf = (segmentId: string) => qa?.report.segments.find((q) => q.segmentId === segmentId);
  const sections: [string, Segment[]][] = [];
  for (const s of take?.segments ?? []) {
    const last = sections.at(-1);
    if (last && last[0] === s.sectionId) last[1].push(s);
    else sections.push([s.sectionId, [s]]);
  }

  return (
    <section className="voice-pronunciation voice-narration" aria-labelledby="narration-title">
      <h4 id="narration-title">Narration</h4>
      <p className="muted">
        Speaks every segment of the approved script with the chosen voice. Segments that did not
        change are reused; only new or edited text is generated and paid for.
      </p>
      <div className="script-actions">
        <button
          className="button button-primary"
          type="button"
          disabled={!canStart || !state.script.approved || busy || readonly}
          onClick={() => void start()}
          data-narration-start
        >
          {busy ? 'Working…' : 'Generate narration with this voice'}
        </button>
        {approval ? (
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={() => void start(approval)}
            data-narration-approve
          >
            Approve up to {approval.toFixed(2)} EUR and start
          </button>
        ) : null}
        {take?.status === 'failed' && !readonly ? (
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={() => void resume(take)}
            data-narration-resume
          >
            Resume take
          </button>
        ) : null}
      </div>
      <p className="muted" role="status" aria-live="polite" data-narration-notice>
        {notice}
      </p>
      {take ? (
        <div
          className="narration-take"
          data-take={take.id}
          data-take-status={take.status}
          data-take-dependency={take.dependency?.status ?? 'none'}
        >
          <p>
            Take of script v{take.scriptVersion} · {take.voiceId} · {take.language} ·{' '}
            {take.speed.toFixed(2)}× · <strong>{take.status}</strong> · {take.generatedSegments}{' '}
            new, {take.reusedSegments} reused of {take.totalSegments} · {take.costEur.toFixed(4)}{' '}
            EUR
          </p>
          {qa ? (
            <div className="narration-qa" data-qa-issues={qa.issues} data-qa-warnings={qa.warnings}>
              <p>
                Audio QA: <strong>{qa.issues}</strong> {qa.issues === 1 ? 'problem' : 'problems'},{' '}
                {qa.warnings} {qa.warnings === 1 ? 'warning' : 'warnings'} · median{' '}
                {qa.report.medianLufs ?? '–'} LUFS, normalised to {qa.report.targetLufs} LUFS ·{' '}
                {qa.report.sampleRate ?? '–'} Hz
              </p>
              {qa.issues ? (
                <p className="muted" data-qa-blocks>
                  Flagged segments must be fixed before render (new text, voice or pace).
                </p>
              ) : null}
              {!readonly && take.status === 'succeeded' ? (
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => void recheck(take)}
                  data-qa-run
                >
                  Check audio again
                </button>
              ) : null}
            </div>
          ) : null}
          {take.status === 'succeeded' ? (
            <NarrationTiming key={take.id + (qa?.createdAt ?? '')} base={base} takeId={take.id} />
          ) : null}
          {take.dependency?.status === 'recheck' ? (
            <p className="muted" data-take-recheck>
              Needs a new take: {take.dependency.reasons.join('; ')}
            </p>
          ) : null}
          <ol className="narration-sections">
            {sections.map(([sectionId, segs]) => (
              <li key={sectionId} data-narration-section={sectionId}>
                <strong>{sectionId}</strong>
                <ul>
                  {segs.map((s) => (
                    <li
                      key={s.id}
                      data-narration-segment={s.segmentId}
                      data-status={s.status}
                      data-qa={
                        qaOf(s.segmentId)?.findings.some((f) => f.severity === 'issue')
                          ? 'issue'
                          : qaOf(s.segmentId)?.findings.length
                            ? 'warning'
                            : qaOf(s.segmentId)
                              ? 'ok'
                              : 'none'
                      }
                    >
                      <span className="script-status">{statusLabel[s.status]}</span> {s.text}
                      {s.status === 'failed' && s.errorCode ? (
                        <p className="muted" data-segment-error={s.errorCode}>
                          Failed: {segmentError[s.errorCode] ?? s.errorCode} ({s.errorCode}).
                        </p>
                      ) : null}
                      {qaOf(s.segmentId)?.findings.length ? (
                        <ul className="narration-findings">
                          {qaOf(s.segmentId)!.findings.map((f) => (
                            <li key={f.code} data-finding={f.code} data-severity={f.severity}>
                              <strong>{f.severity === 'issue' ? 'Problem' : 'Check'}:</strong>{' '}
                              {f.message}
                              {f.code === 'clicks' &&
                              f.severity === 'issue' &&
                              !readonly &&
                              take?.status === 'succeeded' ? (
                                <>
                                  {' '}
                                  <button
                                    type="button"
                                    className="button button-secondary"
                                    disabled={busy}
                                    data-confirm-clicks={s.segmentId}
                                    onClick={() => void confirmClicks(take, s.segmentId)}
                                  >
                                    Listened: sounds clean
                                  </button>
                                </>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {s.audioId ? (
                        <audio controls preload="none" src={`${base}/audio/${s.audioId}`}>
                          <track kind="captions" />
                        </audio>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {take ? (
        <VoiceApprovalPanel
          key={take.id + take.status + (qa?.createdAt ?? '')}
          projectId={projectId}
          readonly={readonly}
        />
      ) : null}
    </section>
  );
}
