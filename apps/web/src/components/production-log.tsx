'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 139 (DEC-170): the production run of this project in step 7: time per phase from
 * Create to the first MP4, actions, failures and paid cost, with the full timeline.
 */
type Phase = {
  key: string;
  label: string;
  start: string | null;
  end: string | null;
  minutes: number | null;
  actions: number;
  failures: number;
  costEur: number;
};
type Entry = { at: string; phase: string; text: string; outcome: 'ok' | 'failed' | 'info' };
type Log = {
  phases: Phase[];
  entries: Entry[];
  totals: {
    startedAt: string | null;
    finishedAt: string | null;
    wallMinutes: number | null;
    renderMinutes: number | null;
    costEur: number;
    failures: number;
  };
  complete: boolean;
};

const stamp = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '–';

export function ProductionLogPanel({ projectId }: { projectId: string }) {
  const [log, setLog] = useState<Log | null>(null);
  const [failed, setFailed] = useState(false);
  const url = `/api/v1/projects/${projectId}/production-log`;
  const load = useCallback(async () => {
    const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as Log | null;
    if (!res?.ok || !body?.phases) return setFailed(true);
    setFailed(false);
    setLog(body);
  }, [url]);
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener('bda:render-status', reload);
    window.addEventListener('bda:render-changed', reload);
    return () => {
      window.removeEventListener('bda:render-status', reload);
      window.removeEventListener('bda:render-changed', reload);
    };
  }, [load]);

  return (
    <section
      className="panel-card production-log"
      aria-labelledby="production-log-title"
      data-production-complete={log ? String(log.complete) : undefined}
    >
      <h3 id="production-log-title">Production log</h3>
      {failed ? (
        <p className="muted" role="status">
          The production log could not be loaded.
        </p>
      ) : !log ? null : (
        <>
          <p data-production-summary>
            {log.complete
              ? `First MP4 ${log.totals.wallMinutes} min after Create (render ${log.totals.renderMinutes ?? '–'} min).`
              : 'No MP4 yet.'}{' '}
            Paid cost {log.totals.costEur.toFixed(2)} EUR · {log.totals.failures} failed action(s).
          </p>
          <div className="production-table-wrap">
            <table className="production-table">
              <caption className="muted">Time per phase (first to last action)</caption>
              <thead>
                <tr>
                  <th scope="col">Phase</th>
                  <th scope="col">From</th>
                  <th scope="col">To</th>
                  <th scope="col">Min</th>
                  <th scope="col">Actions</th>
                  <th scope="col">Failed</th>
                  <th scope="col">EUR</th>
                </tr>
              </thead>
              <tbody>
                {log.phases.map((p) => (
                  <tr key={p.key} data-phase={p.key} data-phase-actions={p.actions}>
                    <th scope="row">{p.label}</th>
                    <td>{stamp(p.start)}</td>
                    <td>{stamp(p.end)}</td>
                    <td>{p.minutes ?? '–'}</td>
                    <td>{p.actions}</td>
                    <td>{p.failures}</td>
                    <td>{p.costEur.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>Timeline ({log.entries.length})</summary>
            <ol className="production-timeline">
              {log.entries.map((e, i) => (
                <li key={i} data-entry-outcome={e.outcome}>
                  <span className="muted">{stamp(e.at)}</span> · {e.text}
                  {e.outcome === 'failed' ? ' (failed)' : ''}
                </li>
              ))}
            </ol>
          </details>
          <p>
            <a className="button button-secondary" href={`${url}?format=md`} download>
              Download log (Markdown)
            </a>
          </p>
        </>
      )}
    </section>
  );
}
