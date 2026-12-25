'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 140 (DEC-189): the last action of wizard step 8. One click queues the PRIVATE
 * YouTube upload of the approved package; the server uploads it (also when this page is
 * closed) and shows progress, the result and a link to YouTube Studio, where the editor makes
 * the video public. A failed try is retried by itself; a final failure says why.
 */
type Upload = {
  id: string;
  packageVersion: number;
  status: 'queued' | 'uploading' | 'uploaded' | 'failed' | 'cancelled';
  attempt: number;
  bytesSent: number;
  bytesTotal: number | null;
  youtubeVideoId: string | null;
  thumbnailSet: boolean | null;
  note: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  availableAt: string;
  studioUrl: string | null;
};
type State = {
  configured: boolean;
  connection: { channelTitle: string } | null;
  upload: Upload | null;
};

const mb = (n: number) => (n / 1_048_576).toFixed(0);

export function YoutubeUploadPanel({
  projectId,
  packageVersion,
  ready,
  readonly,
}: {
  projectId: string;
  /** The approved package version; null while nothing is approved. */
  packageVersion: number | null;
  /** The approved package is the one on screen (no unsaved edits). */
  ready: boolean;
  readonly: boolean;
}) {
  const path = `/api/v1/projects/${projectId}/publish/upload`;
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(path, { cache: 'no-store' }).catch(() => null);
    if (res?.ok) setState((await res.json()) as State);
  }, [path]);

  const running = state?.upload?.status === 'queued' || state?.upload?.status === 'uploading';
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [running, load]);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as
      (State & { error?: { message?: string } }) | null;
    setBusy(false);
    if (res?.ok && json) setState(json);
    else setError(json?.error?.message ?? 'The action failed. Nothing was changed.');
  }

  if (!state)
    return (
      <p role="status" className="loading">
        Loading the YouTube status…
      </p>
    );
  const u = state.upload;
  const forThis = !!u && u.packageVersion === packageVersion;
  const pct = u?.bytesTotal ? Math.floor((100 * u.bytesSent) / u.bytesTotal) : 0;
  const canUpload =
    !readonly &&
    ready &&
    packageVersion !== null &&
    state.configured &&
    !!state.connection &&
    !running &&
    !(forThis && u?.status === 'uploaded');

  return (
    <section className="guided-youtube" aria-labelledby="youtube-heading" data-youtube-upload>
      <h3 id="youtube-heading">YouTube</h3>
      {!state.configured ? (
        <p className="muted" data-youtube-unconfigured>
          YouTube is not set up on this server yet (see “YouTube upload” in the deployment guide).
          Until then: download the MP4 and the thumbnail above and copy title, description and tags
          into YouTube Studio.
        </p>
      ) : !state.connection ? (
        <p data-youtube-disconnected>
          No YouTube channel is connected. <Link href="/admin/youtube">Connect YouTube</Link>
        </p>
      ) : (
        <p className="muted">
          Channel: <strong>{state.connection.channelTitle}</strong> ·{' '}
          <Link href="/admin/youtube">change</Link>
        </p>
      )}

      {u && running ? (
        <div data-youtube-status={u.status}>
          <p role="status">
            {u.status === 'queued'
              ? u.attempt > 0
                ? `Try ${u.attempt} failed (${u.errorMessage ?? u.errorCode}); the next try starts by itself.`
                : 'Waiting for the uploader…'
              : `Uploading as a private video: ${pct} %${u.bytesTotal ? ` (${mb(u.bytesSent)} of ${mb(u.bytesTotal)} MB)` : ''}`}
          </p>
          <progress max={100} value={pct} aria-label="Upload progress" />
          {u.status === 'queued' ? (
            <div className="guided-actions">
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void send({ cancel: u.id })}
              >
                Cancel upload
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {u && u.status === 'uploaded' ? (
        <div data-youtube-status="uploaded">
          <p role="status">
            <strong>Uploaded as a private video</strong>
            {forThis ? '' : ` (package v${u.packageVersion})`}. Make it public in YouTube Studio
            when you are ready.
          </p>
          {u.note ? (
            <ul className="handoff-issues" aria-label="Hints">
              <li data-level="warning">{u.note}</li>
            </ul>
          ) : null}
          {u.studioUrl ? (
            <a
              className="button button-primary"
              href={u.studioUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-youtube-studio
            >
              Open in YouTube Studio
            </a>
          ) : null}
        </div>
      ) : null}

      {u && u.status === 'failed' ? (
        <p role="alert" className="form-error" data-youtube-status="failed">
          The upload failed: {u.errorMessage ?? u.errorCode}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}

      {state.configured &&
      state.connection &&
      !running &&
      !(forThis && u?.status === 'uploaded') ? (
        <div className="guided-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={!canUpload || busy}
            aria-busy={busy}
            onClick={() => void send({ packageVersion })}
            data-youtube-start
          >
            {busy ? 'Starting…' : 'Upload to YouTube (private)'}
          </button>
          {!ready ? <span className="muted">Approve the package first.</span> : null}
        </div>
      ) : null}
    </section>
  );
}
