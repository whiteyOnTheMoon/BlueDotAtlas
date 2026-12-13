'use client';

import { useCallback, useEffect, useState } from 'react';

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
  dependency?: { status: 'current' | 'recheck'; reasons: string[] } | null;
};
type State = {
  script: { version: number | null; approved: boolean };
  takes: Take[];
  latest: Take | null;
};
type Voice = { presetId: string; voiceId: string; language: string; speed: number; style?: string };

const problem = (body: unknown) =>
  (body as { error?: { code?: string; message?: string } } | null)?.error ?? {};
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
    while (current.status !== 'succeeded') {
      const r = await post('/takes/' + current.id + '/run', {});
      if (r.status !== 200) {
        setNotice(problem(r.body).message ?? 'The take stopped.');
        return;
      }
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

  async function resume(take: Take) {
    setBusy(true);
    await runTake({ ...take, status: 'running' });
    setBusy(false);
    await load();
  }

  if (!state) return null;
  const take = state.latest;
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
                    <li key={s.id} data-narration-segment={s.segmentId} data-status={s.status}>
                      <span className="script-status">{statusLabel[s.status]}</span> {s.text}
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
    </section>
  );
}
