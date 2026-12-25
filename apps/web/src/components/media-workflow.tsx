'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MediaJob, StageReport } from '@bluedotatlas/core/media-workflow';

/**
 * Roadmap 134 (DEC-165): the order of media and script work in step 4. Shows each stage of the
 * media workflow and runs only the automatic jobs that are due. Media never start a script.
 */
type Run = {
  seq: number;
  job: MediaJob;
  outcome: string;
  detail: string | null;
  createdAt: string;
};
type State = { locked: boolean; stages: StageReport[]; jobs: MediaJob[]; runs: Run[] };

const LABEL: Record<StageReport['stage'], string> = {
  initial_search: 'First media search (from the topic)',
  initial_pick: 'Initial media pick (by hand)',
  script: 'Script approval (step 5, by hand)',
  scene_search: 'Scene search (for the approved script)',
  preselection: 'Preselection per scene',
};
const STATE: Record<StageReport['state'], string> = {
  done: 'Done',
  due: 'Due',
  stale: 'Needs update',
  waiting: 'Waiting',
  manual: 'Your turn',
  attempted: 'Tried',
};

export function MediaWorkflowPanel({
  projectId,
  readonly,
  onRan,
}: {
  projectId: string;
  readonly: boolean;
  onRan: () => void;
}) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const path = `/api/v1/projects/${projectId}/media-workflow`;

  const load = useCallback(async () => {
    const res = await fetch(path, { cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) {
      setFailed('The media workflow could not be loaded.');
      return;
    }
    setFailed('');
    setState(body as State);
  }, [path]);

  useEffect(() => {
    void load();
    // Other step-4 panels announce searches and picks; the workflow follows them.
    const reload = () => void load();
    window.addEventListener('bda:media-changed', reload);
    return () => window.removeEventListener('bda:media-changed', reload);
  }, [load]);

  async function run() {
    setBusy(true);
    setNotice('');
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as
      | (State & { ran: { job: MediaJob; outcome: string }[] })
      | { error?: { message?: string } }
      | null;
    setBusy(false);
    if (res?.ok && body && 'ran' in body) {
      setState(body);
      setNotice(
        body.ran.length
          ? 'Ran: ' + body.ran.map((r) => `${LABEL[r.job]} (${r.outcome})`).join(', ') + '.'
          : 'Nothing was due.',
      );
      if (body.ran.length) onRan();
    } else {
      setNotice(
        (body as { error?: { message?: string } } | null)?.error?.message ??
          'The media jobs could not be run. Nothing was changed.',
      );
    }
  }

  const due = state?.jobs.length ?? 0;
  const locked = readonly || !!state?.locked;
  return (
    <section
      className="panel-card media-workflow"
      aria-labelledby="media-workflow-title"
      data-workflow-jobs={state ? due : undefined}
    >
      <h3 id="media-workflow-title">Media workflow</h3>
      <p className="muted">
        Media follow the topic and the approved script, never the other way round. Only the jobs
        whose input changed are run, each once per input.
      </p>
      {failed ? (
        <p role="alert" className="form-error">
          {failed}{' '}
          <button className="button button-secondary" type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : !state ? (
        <p className="muted loading" role="status">
          Loading the media workflow…
        </p>
      ) : (
        <>
          <ol className="workflow-stages">
            {state.stages.map((s) => (
              <li key={s.stage} data-stage={s.stage} data-stage-state={s.state}>
                <strong>{LABEL[s.stage]}</strong>{' '}
                <span className="workflow-state">{STATE[s.state]}</span>
                <span className="muted"> — {s.text}</span>
              </li>
            ))}
          </ol>
          <div className="workflow-actions">
            <button
              className="button button-primary"
              type="button"
              disabled={busy || locked || due === 0}
              aria-describedby="media-workflow-hint"
              onClick={() => void run()}
            >
              {busy ? 'Running…' : `Run due media jobs (${due})`}
            </button>
            <span id="media-workflow-hint" className="muted">
              {locked
                ? 'Read-only while the project is in review, approved or archived.'
                : due === 0
                  ? 'Nothing is due: no input changed.'
                  : 'Searches use the enabled media providers.'}
            </span>
          </div>
          {notice ? (
            <p role="status" className="workflow-notice">
              {notice}
            </p>
          ) : null}
          {state.runs.length ? (
            <details>
              <summary>Job log ({state.runs.length})</summary>
              <ul className="workflow-runs">
                {state.runs.map((r) => (
                  <li key={r.seq} data-run-job={r.job} data-run-outcome={r.outcome}>
                    {new Date(r.createdAt).toLocaleString('en-GB', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}{' '}
                    · {LABEL[r.job]} · {r.outcome}
                    {r.detail ? <span className="muted"> — {r.detail}</span> : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}
