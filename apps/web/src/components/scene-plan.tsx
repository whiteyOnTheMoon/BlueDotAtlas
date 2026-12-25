'use client';

import { useCallback, useEffect, useState } from 'react';
import { GAP_TEXT, type ScenePlan } from '@bluedotatlas/core/scene-director';

/**
 * Roadmap 135 (DEC-166): the scene plan in step 7. Every scene shows its time on the approved
 * narration, its visual, its sources and the medium or animation; gaps are listed, never hidden.
 */
type Saved = {
  locked: boolean;
  latest: { version: number; planHash: string; ready: boolean; createdAt: string } | null;
  versions: { version: number; ready: boolean; createdAt: string }[];
};
type State = {
  plan: ScenePlan;
  planHash: string;
  narrationReasons: string[];
  saved: Saved;
  upToDate: boolean;
};

const time = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} s`);

function medium(m: ScenePlan['scenes'][number]['medium']) {
  if (!m) return '—';
  if (m.type === 'media') return `${m.assetIds.length} project medium/media`;
  return `Animation: ${m.animation}${m.reason === 'fallback' ? ' (documented fallback)' : ''}`;
}

export function ScenePlanPanel({ projectId }: { projectId: string }) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const path = `/api/v1/projects/${projectId}/scene-plan`;

  const load = useCallback(async () => {
    const res = await fetch(path, { cache: 'no-store' }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as
      State | { error?: { message?: string } } | null;
    if (!res?.ok || !body || !('plan' in body)) {
      setState(null);
      setFailed(
        (body as { error?: { message?: string } } | null)?.error?.message ??
          'The scene plan could not be loaded.',
      );
      return;
    }
    setFailed('');
    setState(body);
  }, [path]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setBusy(true);
    setNotice('');
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as
      (State & { created: boolean }) | { error?: { message?: string } } | null;
    setBusy(false);
    if (res?.ok && body && 'plan' in body) {
      setState(body);
      window.dispatchEvent(new Event('bda:scene-plan-saved'));
      setNotice(
        body.created
          ? `Saved as scene plan version ${body.saved.latest?.version}.`
          : 'The plan is unchanged; no new version.',
      );
    } else {
      setNotice(
        (body as { error?: { message?: string } } | null)?.error?.message ??
          'The scene plan could not be saved. Nothing was changed.',
      );
    }
  }

  const plan = state?.plan;
  return (
    <section
      className="panel-card scene-plan"
      aria-labelledby="scene-plan-title"
      data-scene-plan-ready={plan ? String(plan.ready) : undefined}
    >
      <h3 id="scene-plan-title">Scene plan</h3>
      <p className="muted">
        Every scene needs a time on the approved narration, a visual, a source and a medium or
        animation. Only a plan without gaps is ready for rendering.
      </p>
      {failed ? (
        <p role="alert" className="form-error">
          {failed}{' '}
          <button className="button button-secondary" type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : !plan || !state ? (
        <p className="muted loading" role="status">
          Loading the scene plan…
        </p>
      ) : (
        <>
          <p role="status" className={plan.ready ? 'scene-plan-ready' : 'scene-plan-gaps'}>
            {plan.ready
              ? `Ready: all ${plan.summary.scenes} scenes are complete.`
              : `${plan.summary.complete} of ${plan.summary.scenes} scenes complete, ${plan.summary.gaps} gap(s).`}{' '}
            {state.saved.latest
              ? state.upToDate
                ? `Saved as version ${state.saved.latest.version}.`
                : `Differs from saved version ${state.saved.latest.version}.`
              : 'Not saved yet.'}
          </p>
          {state.narrationReasons.length ? (
            <p className="muted">
              No approved narration timing: {state.narrationReasons.join('; ')}
            </p>
          ) : null}
          <div className="table-scroll">
            <table className="scene-plan-table">
              <thead>
                <tr>
                  <th scope="col">Scene</th>
                  <th scope="col">Time</th>
                  <th scope="col">Visual</th>
                  <th scope="col">Sources</th>
                  <th scope="col">Medium</th>
                  <th scope="col">Gaps</th>
                </tr>
              </thead>
              <tbody>
                {plan.scenes.map((s) => (
                  <tr key={s.segmentId} data-scene={s.segmentId} data-gaps={s.gaps.length}>
                    <th scope="row">
                      {s.segmentId}
                      <span className="muted"> · {s.section}</span>
                    </th>
                    <td data-label="Time">
                      {time(s.start)} – {time(s.end)}
                    </td>
                    <td data-label="Visual">
                      {s.visual ? `${s.visual.kind}: ${s.visual.subject}` : '—'}
                    </td>
                    <td data-label="Sources">{s.sources.length ? s.sources.join(', ') : '—'}</td>
                    <td data-label="Medium">{medium(s.medium)}</td>
                    <td data-label="Gaps">
                      {s.gaps.length
                        ? s.gaps.map((g) => GAP_TEXT[g]).join(' ')
                        : s.warnings.length
                          ? s.warnings.join(' ')
                          : 'None'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            className="button button-primary"
            type="button"
            disabled={busy || state.saved.locked || state.upToDate}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save scene plan'}
          </button>
          {notice ? (
            <p role="status" className="muted">
              {notice}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
