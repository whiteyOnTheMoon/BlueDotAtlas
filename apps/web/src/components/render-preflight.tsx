'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { RenderPreflight } from '@bluedotatlas/core/render-preflight';
import { wizardStepSlugs } from '@bluedotatlas/core/status';

/**
 * Roadmap 136 (DEC-167): the RenderPreflight in step 7. Every required item must pass before
 * "Generate Video"; a red item names its reason and the step that fixes it.
 */
const STATUS = { pass: 'OK', warn: 'Warning', fail: 'Blocked' } as const;

export function RenderPreflightPanel({ projectId }: { projectId: string }) {
  const [state, setState] = useState<RenderPreflight | null>(null);
  const [failed, setFailed] = useState('');
  const [render, setRender] = useState<{ enabled: boolean; active: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const path = `/api/v1/projects/${projectId}/render-preflight`;

  const load = useCallback(async () => {
    const res = await fetch(path, { cache: 'no-store' }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as RenderPreflight | null;
    if (!res?.ok || !body?.items) {
      setFailed('The preflight could not be loaded.');
      return;
    }
    setFailed('');
    setState(body);
    const r = await fetch(`/api/v1/projects/${projectId}/renders`, { cache: 'no-store' }).catch(
      () => null,
    );
    const list = (await r?.json().catch(() => null)) as {
      enabled: boolean;
      items: { status: string }[];
    } | null;
    setRender(
      r?.ok && list
        ? {
            enabled: list.enabled,
            active: list.items.some((j) => j.status === 'queued' || j.status === 'running'),
          }
        : { enabled: false, active: false },
    );
  }, [path, projectId]);

  async function generate() {
    setBusy(true);
    setNotice('');
    const res = await fetch(`/api/v1/projects/${projectId}/renders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    setBusy(false);
    if (res?.status === 202) {
      setNotice('The render is queued. It runs on the server, also when you close this page.');
      window.dispatchEvent(new Event('bda:render-changed'));
    } else setNotice(body?.error?.message ?? 'The render could not be started.');
    void load();
  }

  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener('bda:scene-plan-saved', reload);
    window.addEventListener('bda:render-changed', reload);
    window.addEventListener('bda:render-status', reload);
    return () => {
      window.removeEventListener('bda:render-status', reload);
      window.removeEventListener('bda:scene-plan-saved', reload);
      window.removeEventListener('bda:render-changed', reload);
    };
  }, [load]);

  const blocked = state?.items.filter((i) => i.required && i.status === 'fail') ?? [];
  return (
    <section
      className="panel-card render-preflight"
      aria-labelledby="render-preflight-title"
      data-preflight-ready={state ? String(state.ready) : undefined}
    >
      <h3 id="render-preflight-title">Render preflight</h3>
      <p className="muted">
        Every required item must be green before the video can be generated. Warnings do not block,
        but read them first.
      </p>
      {failed ? (
        <p role="alert" className="form-error">
          {failed}{' '}
          <button className="button button-secondary" type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : !state ? (
        <p className="muted" role="status">
          Running the preflight…
        </p>
      ) : (
        <>
          <ul className="preflight-items">
            {state.items.map((item) => (
              <li
                key={item.key}
                data-preflight-item={item.key}
                data-preflight-status={item.status}
                className={'preflight-' + item.status}
              >
                <span className="preflight-badge">{STATUS[item.status]}</span>{' '}
                <strong>{item.label}</strong>
                {item.required ? null : <span className="muted"> (optional)</span>}
                {item.reasons.length ? (
                  <>
                    {': '}
                    {item.reasons.join(' ')}
                    {item.status === 'fail' ? (
                      <>
                        {' · '}
                        <Link
                          href={`/admin/projects/${projectId}/studio/${wizardStepSlugs[item.step - 1]}`}
                        >
                          Go to step {item.step}
                        </Link>
                      </>
                    ) : null}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          {state.estimate ? (
            <p className="muted">
              Film length {state.estimate.filmMinutes} min · estimated render time{' '}
              {state.estimate.renderMinutes} min on the server.
            </p>
          ) : null}
          <div className="preflight-actions">
            <button
              className="button button-primary"
              type="button"
              disabled={!state.ready || !render?.enabled || render.active || busy}
              aria-describedby="preflight-generate-note"
              data-generate-video
              onClick={() => void generate()}
            >
              {busy ? 'Starting…' : 'Generate Video'}
            </button>
            <p id="preflight-generate-note" role="status" className="preflight-note">
              {blocked.length
                ? `Blocked by ${blocked.length} required item(s): ${blocked.map((i) => i.label).join(', ')}.`
                : !render
                  ? 'Checking the render service…'
                  : !render.enabled
                    ? 'All required items pass, but rendering is not enabled on this server.'
                    : render.active
                      ? 'A render of this project is running; see Render below.'
                      : 'All required items pass. The video can be generated.'}
            </p>
          </div>
          {notice ? (
            <p role="status" className="muted" data-generate-notice>
              {notice}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
