'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { BrandMark } from './brand-mark';

/**
 * Roadmap 140 (DEC-189): connect or disconnect the studio's YouTube channel. Google sends the
 * browser back here after the consent (`?result=`). The channel only receives PRIVATE uploads
 * that the editor starts in wizard step 8.
 */
type State = {
  configured: boolean;
  missing: string[];
  redirectUri: string | null;
  connection: { channelId: string; channelTitle: string; createdAt: string } | null;
};

const RESULTS: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: 'YouTube is connected.' },
  declined: { ok: false, text: 'The consent was cancelled at Google. Nothing was changed.' },
  state_mismatch: {
    ok: false,
    text: 'The answer from Google did not match this browser session (or took longer than 10 minutes). Please try again.',
  },
  token_failed: {
    ok: false,
    text: 'Google did not issue a token. Check the client id, secret and redirect address.',
  },
  no_refresh_token: {
    ok: false,
    text: 'Google issued no lasting access. Remove “BlueDotAtlas” under myaccount.google.com → Security → Third-party access, then connect again.',
  },
  scope_missing: {
    ok: false,
    text: 'The upload permission was not granted. Connect again and allow “Manage your YouTube videos”.',
  },
  no_channel: { ok: false, text: 'This Google account has no YouTube channel.' },
  not_configured: { ok: false, text: 'YouTube is not set up on this server.' },
};

export function YoutubeConnectionView({ result }: { result: string | null }) {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/v1/youtube', { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) {
      setError('The YouTube status could not be loaded.');
      return;
    }
    setState((await res.json()) as State);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function post(path: string) {
    setBusy(true);
    setError('');
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as {
      url?: string;
      error?: { message?: string };
    } | null;
    if (res?.ok && body?.url) {
      window.location.assign(body.url);
      return;
    }
    setBusy(false);
    if (!res?.ok) setError(body?.error?.message ?? 'The action failed.');
    await load();
  }

  const shown = result ? RESULTS[result] : null;
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin · YouTube</span>
        </div>
      </header>
      <main className="container admin-view" data-youtube-connection>
        <div className="project-navigation">
          <nav aria-label="YouTube navigation">
            <Link href="/admin">Dashboard</Link>
            <Link href="/admin/projects">Projects</Link>
          </nav>
        </div>
        <h1>YouTube channel</h1>
        {shown ? (
          <p
            role={shown.ok ? 'status' : 'alert'}
            className={shown.ok ? '' : 'form-error'}
            data-youtube-result={result}
          >
            {shown.text}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="form-error">
            {error}
          </p>
        ) : null}
        {!state ? (
          <p role="status" className="loading">
            Loading the YouTube status…
          </p>
        ) : !state.configured ? (
          <section className="panel-card" data-youtube-unconfigured>
            <p>YouTube is not set up on this server yet. Missing in the private settings file:</p>
            <ul>
              {state.missing.map((m) => (
                <li key={m}>
                  <code>{m}</code>
                </li>
              ))}
            </ul>
            <p className="muted">See “YouTube upload” in the deployment guide.</p>
          </section>
        ) : state.connection ? (
          <section className="panel-card" data-youtube-connected>
            <p>
              Connected channel: <strong>{state.connection.channelTitle}</strong>
            </p>
            <p className="muted">
              Films are uploaded as <strong>private</strong> videos only when you click “Upload to
              YouTube (private)” in step 8. You make them public yourself in YouTube Studio.
            </p>
            <div className="guided-actions">
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void post('/api/v1/youtube/disconnect')}
              >
                Disconnect
              </button>
            </div>
          </section>
        ) : (
          <section className="panel-card" data-youtube-disconnected>
            <p>
              Connect the YouTube channel the films go to. Google asks for permission to upload
              videos; BlueDotAtlas only ever uploads them as private.
            </p>
            <div className="guided-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void post('/api/v1/youtube/connect')}
                data-youtube-connect
              >
                {busy ? 'Opening Google…' : 'Connect YouTube'}
              </button>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
