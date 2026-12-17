'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 129: VoiceApproval in Voice Studio and the narration the renderer will use (step 7).
 * Approval is versioned; scenes whose length changed against the previous approval are listed
 * for review of their visuals.
 */
type Change = {
  sectionId: string;
  before: number | null;
  after: number | null;
  delta: number | null;
  status: 'unchanged' | 'changed' | 'new' | 'removed';
};
type Approval = {
  id: string;
  version: number;
  takeId: string;
  decision: 'approved' | 'revoked';
  scriptVersion: number;
  durationSeconds: number;
  timelineUpdate: { first: boolean; changes: Change[]; recheckSections: string[] } | null;
  createdAt: string;
};
type Blocker = { code: string; message: string };
type State = {
  status: 'current' | 'stale' | 'none';
  reasons: string[];
  latest: Approval | null;
  approval: Approval | null;
  history: Approval[];
  candidate: {
    take: { id: string; voiceId: string; scriptVersion: number; status: string };
    blockers: Blocker[];
    notes?: Blocker[];
  } | null;
};

const seconds = (v: number | null) => (v === null ? '–' : v.toFixed(1) + ' s');
const signed = (v: number | null) => (v === null ? '' : (v > 0 ? '+' : '') + v.toFixed(1) + ' s');

export function VoiceApprovalPanel({
  projectId,
  readonly,
}: {
  projectId: string;
  readonly: boolean;
}) {
  const url = '/api/v1/projects/' + projectId + '/voice/approval';
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (r.status === 200) setState((await r.json()) as State);
  }, [url]);
  useEffect(() => {
    void load();
  }, [load]);

  async function decide(takeId: string, decision: 'approved' | 'revoked') {
    if (!state) return;
    setBusy(true);
    const r = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ takeId, decision, expectedVersion: state.latest?.version ?? 0 }),
    });
    const body = (await r.json().catch(() => null)) as {
      approval?: Approval;
      error?: { message?: string };
    } | null;
    setBusy(false);
    setNotice(
      r.status === 201
        ? decision === 'approved'
          ? `Narration v${body?.approval?.version} approved.`
          : 'Approval revoked. Nothing can be rendered until a narration is approved.'
        : (body?.error?.message ?? 'The decision failed.'),
    );
    await load();
  }

  if (!state) return null;
  const a = state.approval;
  const cand = state.candidate;
  const candIsApproved = !!a && !!cand && a.takeId === cand.take.id && state.status === 'current';
  const changes = a?.timelineUpdate?.changes.filter((c) => c.status !== 'unchanged') ?? [];

  return (
    <section
      className="voice-pronunciation voice-approval"
      aria-labelledby="voice-approval-title"
      data-voice-approval={state.status}
    >
      <h4 id="voice-approval-title">Narration approval</h4>
      {a ? (
        <p data-approved-take={a.takeId} data-approved-version={a.version}>
          <strong>
            Approved narration v{a.version}
            {state.status === 'stale' ? ' (no longer valid)' : ''}
          </strong>{' '}
          · script v{a.scriptVersion} · {seconds(a.durationSeconds)} ·{' '}
          {new Date(a.createdAt).toLocaleString()}
        </p>
      ) : (
        <p className="muted">{state.reasons.join(' ')}</p>
      )}
      {state.status === 'stale' ? (
        <ul className="narration-findings" data-approval-stale>
          {state.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      {a?.timelineUpdate ? (
        a.timelineUpdate.first ? (
          <p className="muted" data-timeline-first>
            First approved timeline: {a.timelineUpdate.changes.length} scenes.
          </p>
        ) : changes.length ? (
          <div data-timeline-recheck={a.timelineUpdate.recheckSections.length}>
            <p>Scene durations changed: check the visuals of these scenes.</p>
            <ul className="narration-findings">
              {changes.map((c) => (
                <li key={c.sectionId} data-timeline-change={c.sectionId} data-change={c.status}>
                  <strong>{c.sectionId}</strong>:{' '}
                  {c.status === 'new'
                    ? `new scene (${seconds(c.after)})`
                    : c.status === 'removed'
                      ? `removed (was ${seconds(c.before)})`
                      : `${seconds(c.before)} → ${seconds(c.after)} (${signed(c.delta)})`}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="muted" data-timeline-unchanged>
            Scene durations unchanged against the previous approval.
          </p>
        )
      ) : null}
      {cand && !candIsApproved ? (
        <div className="voice-approval-candidate" data-candidate={cand.take.id}>
          <p>
            Latest take: {cand.take.voiceId} · script v{cand.take.scriptVersion} ·{' '}
            {cand.take.status}
          </p>
          {cand.blockers.length ? (
            <ul className="narration-findings" data-approval-blockers>
              {cand.blockers.map((b) => (
                <li key={b.code} data-approval-blocker={b.code}>
                  <strong>Blocked:</strong> {b.message}
                </li>
              ))}
            </ul>
          ) : null}
          {cand.notes?.length ? (
            <ul className="narration-findings" data-approval-notes>
              {cand.notes.map((n) => (
                <li key={n.code} data-approval-note={n.code}>
                  <strong>Note:</strong> {n.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <div className="script-actions">
        {cand && !candIsApproved ? (
          <button
            className="button button-primary"
            type="button"
            disabled={busy || readonly || cand.blockers.length > 0}
            onClick={() => void decide(cand.take.id, 'approved')}
            data-voice-approve
          >
            Approve this narration
          </button>
        ) : null}
        {a && state.latest?.decision === 'approved' ? (
          <button
            className="button button-secondary"
            type="button"
            disabled={busy || readonly}
            onClick={() => void decide(a.takeId, 'revoked')}
            data-voice-revoke
          >
            Revoke approval
          </button>
        ) : null}
      </div>
      <p className="muted" role="status" aria-live="polite" data-approval-notice>
        {notice}
      </p>
      {state.history.length ? (
        <details>
          <summary>Approval history ({state.history.length})</summary>
          <ol className="voice-approval-history">
            {state.history.map((h) => (
              <li key={h.id} data-history-version={h.version} data-decision={h.decision}>
                v{h.version} · {h.decision} · script v{h.scriptVersion} ·{' '}
                {new Date(h.createdAt).toLocaleString()}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}

type RenderNarration = {
  approval: { version: number; takeId: string; scriptVersion: number };
  take: { voiceId: string; language: string };
  timing: { durationSeconds: number; sections: unknown[] };
};

/** Step 7: the narration a render would use, or why there is none. */
export function RenderNarration({ projectId }: { projectId: string }) {
  const url = '/api/v1/projects/' + projectId + '/voice/approved-narration';
  const [data, setData] = useState<RenderNarration | null>(null);
  const [reasons, setReasons] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      const body = (await r.json().catch(() => null)) as
        | (RenderNarration & { error?: { message?: string; details?: { reasons?: string[] } } })
        | null;
      if (!live) return;
      if (r.status === 200 && body) setData(body);
      else setReasons(body?.error?.details?.reasons ?? [body?.error?.message ?? 'Unavailable']);
    })();
    return () => {
      live = false;
    };
  }, [url]);
  if (!data && !reasons) return null;
  return (
    <section
      className="voice-pronunciation render-narration"
      aria-labelledby="render-narration-title"
      data-render-narration={data ? 'approved' : 'missing'}
      data-render-take={data?.approval.takeId ?? ''}
    >
      <h4 id="render-narration-title">Narration for render</h4>
      {data ? (
        <p>
          The render uses approved narration v{data.approval.version} ({data.take.voiceId},{' '}
          {data.take.language}, script v{data.approval.scriptVersion}, {data.timing.sections.length}{' '}
          scenes, {seconds(data.timing.durationSeconds)}).
        </p>
      ) : (
        <>
          <p>
            <strong>No approved narration.</strong> Approve a take in Voice Studio before rendering.
          </p>
          <ul className="narration-findings">
            {reasons!.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
