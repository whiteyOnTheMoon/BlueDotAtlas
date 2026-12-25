'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Roadmap 137 (DEC-168): render control in step 7. Shows the project's renders with status,
 * progress, a non-binding ETA and the log; a running render can be cancelled, a failed or
 * cancelled one retried. A finished film plays here and can be downloaded. The render runs in
 * the worker: closing this page does not stop it.
 */
type Job = {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  progressPct: number;
  errorCode: string | null;
  cancelRequested: boolean;
  etaMinutes: number | null;
  createdAt: string;
  manifest: {
    scenePlanVersion: number;
    scriptVersion: number;
    filmSeconds: number;
    retryOf: string | null;
  };
  events: { seq: number; event: string; message: string; createdAt: string }[];
  mediaUrl: string | null;
  downloadUrl: string | null;
  /** 138: why a finished render no longer matches the current inputs (empty = current). */
  outdated: string[];
};

const STATUS: Record<Job['status'], string> = {
  queued: 'Queued',
  running: 'Rendering',
  succeeded: 'Finished',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

export function RenderControlPanel({ projectId }: { projectId: string }) {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `/api/v1/projects/${projectId}/renders`;

  const load = useCallback(async () => {
    const res = await fetch(base, { cache: 'no-store' }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { enabled: boolean; items: Job[] } | null;
    if (!res?.ok || !body) {
      setFailed('The render status could not be loaded.');
      return;
    }
    setFailed('');
    setEnabled(body.enabled);
    setJobs(body.items);
  }, [base]);

  const active = jobs?.some((j) => j.status === 'queued' || j.status === 'running') ?? false;
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener('bda:render-changed', reload);
    return () => window.removeEventListener('bda:render-changed', reload);
  }, [load]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [active, load]);
  // The preflight's "Generate Video" unlocks again once the render ends.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current !== active) window.dispatchEvent(new Event('bda:render-status'));
    wasActive.current = active;
  }, [active]);

  async function act(job: Job, action: 'cancel' | 'retry') {
    setBusy(true);
    setNotice('');
    const res = await fetch(`${base}/${job.id}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as {
      status?: string;
      error?: { message?: string };
    } | null;
    setBusy(false);
    if (res?.ok)
      setNotice(
        action === 'retry'
          ? 'A new render is queued.'
          : body?.status === 'cancelled'
            ? 'The render was cancelled.'
            : 'Cancelling: the worker stops the render.',
      );
    else setNotice(body?.error?.message ?? 'The action failed. Nothing was changed.');
    window.dispatchEvent(new Event('bda:render-changed'));
    void load();
  }

  const latest = jobs?.[0];
  const outdated = latest?.status === 'succeeded' && latest.outdated.length > 0;
  return (
    <section
      className="panel-card render-control"
      aria-labelledby="render-control-title"
      data-render-status={latest?.status ?? 'none'}
      data-render-current={latest?.status === 'succeeded' ? String(!outdated) : undefined}
    >
      <h3 id="render-control-title">Render</h3>
      {failed ? (
        <p role="alert" className="form-error">
          {failed}
        </p>
      ) : !jobs ? (
        <p className="muted loading" role="status">
          Loading the renders…
        </p>
      ) : !latest ? (
        <p className="muted">
          No render yet.{' '}
          {enabled
            ? 'Start one with “Generate Video” above.'
            : 'Rendering is not enabled on this server.'}
        </p>
      ) : (
        <>
          <div className="render-current" data-render-job={latest.id}>
            <p>
              <strong data-render-state>
                {STATUS[latest.status]}
                {latest.status === 'succeeded'
                  ? outdated
                    ? ' · outdated'
                    : ' · current version'
                  : ''}
              </strong>
              {latest.cancelRequested && latest.status === 'running' ? ' · cancelling…' : ''}
              {' · '}scene plan v{latest.manifest.scenePlanVersion}, script v
              {latest.manifest.scriptVersion}, {Math.round(latest.manifest.filmSeconds)} s film
              {latest.manifest.retryOf ? ' · retry' : ''}
            </p>
            <progress
              max={100}
              value={latest.progressPct}
              aria-label={`Render progress ${latest.progressPct} %`}
            />
            <p className="muted">
              {latest.progressPct} %
              {latest.etaMinutes && (latest.status === 'queued' || latest.status === 'running')
                ? ` · about ${latest.etaMinutes} min left (estimate, not binding)`
                : ''}
              {latest.errorCode ? ` · error: ${latest.errorCode}` : ''}
            </p>
            <div className="render-actions">
              {latest.status === 'queued' || latest.status === 'running' ? (
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={busy || latest.cancelRequested}
                  onClick={() => void act(latest, 'cancel')}
                  data-render-cancel
                >
                  Cancel render
                </button>
              ) : null}
              {latest.status === 'failed' || latest.status === 'cancelled' ? (
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={busy || !enabled}
                  onClick={() => void act(latest, 'retry')}
                  data-render-retry
                >
                  Retry render
                </button>
              ) : null}
            </div>
            {outdated ? (
              <div className="render-outdated" role="alert" data-render-outdated>
                <p>
                  <strong>Out of date – not the final version.</strong> The inputs changed after
                  this render:
                </p>
                <ul>
                  {latest.outdated.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p>Generate the video again once the preflight is green.</p>
              </div>
            ) : null}
            {latest.mediaUrl ? (
              <div className="render-result">
                <video
                  controls
                  preload="metadata"
                  src={latest.mediaUrl}
                  aria-label={outdated ? 'Outdated render (not final)' : 'Rendered film'}
                  data-render-player
                />
                <a
                  className="button button-secondary"
                  href={latest.downloadUrl ?? '#'}
                  data-render-download
                >
                  {outdated ? 'Download outdated MP4' : 'Download MP4'}
                </a>
                <p className="muted">Private render; it is not published.</p>
              </div>
            ) : null}
            <details>
              <summary>Log ({latest.events.length})</summary>
              <ol className="render-log">
                {latest.events.map((e) => (
                  <li key={e.seq} data-render-event={e.event}>
                    <span className="muted">{time(e.createdAt)}</span> {e.message}
                  </li>
                ))}
              </ol>
            </details>
          </div>
          {notice ? (
            <p role="status" className="muted">
              {notice}
            </p>
          ) : null}
          {jobs.length > 1 ? (
            <details>
              <summary>Earlier renders ({jobs.length - 1})</summary>
              <ul className="render-history">
                {jobs.slice(1).map((j) => (
                  <li key={j.id}>
                    {time(j.createdAt)} · {STATUS[j.status]}
                    {j.status === 'succeeded' && j.outdated.length ? ' (outdated)' : ''}
                    {j.errorCode ? ` (${j.errorCode})` : ''}
                    {j.downloadUrl ? (
                      <>
                        {' · '}
                        <a href={j.downloadUrl}>Download</a>
                      </>
                    ) : null}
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
