'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ProductionLogPanel } from './production-log';
import { RenderControlPanel } from './render-control';
import { RenderPreflightPanel } from './render-preflight';
import { ScenePlanPanel } from './scene-plan';

/**
 * Roadmap 159 (DEC-184): wizard step 7, the video. "Generate video" saves the scene plan
 * (135), runs the preflight (136) and queues the render (137) in one action; a blocking item
 * is named with the step that fixes it. Progress, player and download come from the render
 * control. Coming from the voice approval ("Generate video →") it starts by itself once.
 */

type Item = { key: string; label: string; required: boolean; status: string; reasons: string[] };
type Job = {
  id: string;
  status: string;
  outdated: string[];
  errorCode?: string | null;
  events?: { event: string; message: string }[];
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
const problemText = (body: Record<string, unknown> | null, fallback: string) =>
  (body?.error as { message?: string } | undefined)?.message ?? fallback;

const STEP_NAMES: Record<number, string> = {
  1: 'title',
  2: 'research',
  3: 'research',
  4: 'media',
  5: 'script',
  6: 'voice',
  7: 'video',
};

/** Set by "Generate video →" in step 6; step 7 reads and clears it on its first load. */
export const AUTOSTART_KEY = 'bda-generate-video-';

export function GuidedVideo({
  projectId,
  readonly,
  onNext,
}: {
  projectId: string;
  readonly: boolean;
  onNext?: () => void;
}) {
  const base = '/api/v1/projects/' + projectId;
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [enabled, setEnabled] = useState(false);
  // 159: a failed status request (server or database busy) is not "not set up": retry quietly.
  const [unreachable, setUnreachable] = useState(false);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [blocking, setBlocking] = useState<(Item & { step?: number })[]>([]);
  const started = useRef(false);
  const [autoStart, setAutoStart] = useState(false);
  useEffect(() => {
    if (sessionStorage.getItem(AUTOSTART_KEY + projectId) !== '1') return;
    sessionStorage.removeItem(AUTOSTART_KEY + projectId);
    setAutoStart(true);
  }, [projectId]);

  const load = useCallback(async () => {
    const r = await call(base + '/renders');
    if (retry.current) clearTimeout(retry.current);
    if (r.status !== 200) {
      setUnreachable(true);
      setJobs((j) => j ?? []);
      retry.current = setTimeout(() => void load(), 4000);
      return;
    }
    setUnreachable(false);
    setEnabled(!!r.body?.enabled);
    setJobs((r.body?.items as Job[]) ?? []);
  }, [base]);

  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener('bda:render-status', reload);
    window.addEventListener('bda:render-changed', reload);
    return () => {
      if (retry.current) clearTimeout(retry.current);
      window.removeEventListener('bda:render-status', reload);
      window.removeEventListener('bda:render-changed', reload);
    };
  }, [load]);

  const generate = useCallback(async () => {
    setBusy(true);
    setError('');
    setBlocking([]);
    try {
      const plan = await call(base + '/scene-plan', 'POST', {});
      if (plan.status !== 200 && plan.status !== 201) {
        setError(problemText(plan.body, 'The scene plan could not be saved.'));
        return;
      }
      window.dispatchEvent(new Event('bda:scene-plan-saved'));
      const check = await call(base + '/render-preflight');
      const items = (check.body?.items as (Item & { step?: number })[] | undefined) ?? [];
      if (check.status !== 200 || !check.body?.ready) {
        setBlocking(items.filter((i) => i.required && i.status === 'fail'));
        if (check.status !== 200) setError('The render check could not be loaded.');
        return;
      }
      const render = await call(base + '/renders', 'POST', {});
      if (render.status !== 202) {
        setError(problemText(render.body, 'The render could not be started.'));
        return;
      }
      window.dispatchEvent(new Event('bda:render-changed'));
    } finally {
      setBusy(false);
      await load();
    }
  }, [base, load]);

  const active = !!jobs?.some((j) => j.status === 'queued' || j.status === 'running');
  const latest = jobs?.[0] ?? null;
  const current = latest?.status === 'succeeded' && !latest.outdated.length;

  // From "Generate video →" in step 6: start once, unless a render is running or current.
  useEffect(() => {
    if (!autoStart || started.current || jobs === null || readonly || !enabled) return;
    started.current = true;
    if (!active && !current) void generate();
  }, [autoStart, jobs, readonly, enabled, active, current, generate]);

  if (jobs === null)
    return (
      <p role="status" className="loading">
        Loading the video…
      </p>
    );

  return (
    <>
      <p className="muted">
        One action: the scene plan is saved from the approved script, voice and media, every render
        check runs, and the film is rendered on the server (also when you close this page). No cost.
      </p>
      {unreachable ? (
        <p role="status" className="muted" data-render-unreachable>
          The server is busy right now; trying again in a few seconds…
        </p>
      ) : !enabled ? (
        <p role="alert" className="form-error" data-render-disabled>
          The render worker is not set up on this server yet (see the deployment guide).
        </p>
      ) : null}
      {!readonly && enabled && !active ? (
        <div className="guided-actions">
          <button
            type="button"
            className={current ? 'button button-secondary' : 'button button-primary'}
            disabled={busy}
            aria-busy={busy}
            onClick={() => void generate()}
            data-guided-generate
          >
            {busy ? 'Checking…' : current ? 'Generate the video again' : 'Generate video'}
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="form-error" data-guided-video-error>
          {error}
        </p>
      ) : null}
      {latest?.status === 'failed' && !active ? (
        <p role="alert" className="form-error" data-guided-render-failed>
          The last render failed
          {latest.events?.at(-1)?.message
            ? `: ${latest.events.at(-1)!.message.slice(0, 240)}`
            : '.'}{' '}
          “Generate video” starts a new one.
        </p>
      ) : null}
      {blocking.length ? (
        <ul className="handoff-issues" aria-label="Before the render" data-video-blocked>
          {blocking.map((i) => (
            <li key={i.key} data-level="error">
              <strong>{i.label}:</strong> {i.reasons.join(' ') || 'not ready'}
              {i.step && STEP_NAMES[i.step] ? ` (step “${STEP_NAMES[i.step]}”)` : ''}
            </li>
          ))}
        </ul>
      ) : null}
      <RenderControlPanel projectId={projectId} />
      {current && onNext ? (
        <div className="guided-actions">
          <button type="button" className="button button-primary" onClick={onNext} data-video-next>
            Prepare publishing →
          </button>
        </div>
      ) : null}
      <details className="guided-details">
        <summary>Scene plan, render checks and production log</summary>
        <ScenePlanPanel projectId={projectId} />
        <RenderPreflightPanel projectId={projectId} />
        <ProductionLogPanel projectId={projectId} />
      </details>
    </>
  );
}
