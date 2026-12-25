'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BrandMark } from './brand-mark';

/**
 * Roadmap 103: own media uploads. The file goes into quarantine; the media worker checks its
 * content (signature, streams, decode test) before it reaches the library. Rejected files never
 * reach a renderer path; the reasons are shown here. Accepted files are unreviewed: their
 * rights still need to be documented.
 */
type Upload = {
  id: string;
  status: 'quarantined' | 'accepted' | 'rejected';
  displayName: string;
  format: string;
  sizeBytes: number;
  problems: string[];
  probe: { width: number | null; height: number | null; durationMs: number | null } | null;
  assetId: string | null;
  uploadedAt: string;
};
type Format = { id: string; label: string; mimeType: string; kind: string; maxBytes: number };
type Listing = {
  uploads: Upload[];
  usageBytes: number;
  quotaBytes: number;
  maxBytes: number;
  formats: Format[];
};

const PROBLEMS: Record<string, string> = {
  unknown_format: 'not an accepted format (judged by the content)',
  declared_type_mismatch: 'file type does not match the content',
  too_large: 'too large',
  empty: 'empty file',
  quota_exceeded: 'upload space full',
  probe_failed: 'not readable as media (damaged?)',
  container_mismatch: 'container does not match the signature',
  no_media_stream: 'no picture or sound',
  too_many_streams: 'too many streams',
  codec_not_allowed: 'codec not accepted',
  dimensions_out_of_range: 'width/height out of range',
  duration_out_of_range: 'length out of range',
  unexpected_stream: 'embedded attachments or subtitles',
  decode_errors: 'decoding reported errors (damaged)',
  size_mismatch: 'stored file differs from the upload',
  duplicate: 'already in the library',
};
const STATUS: Record<Upload['status'], string> = {
  quarantined: 'In quarantine – being checked',
  accepted: 'Accepted – in the library, rights unreviewed',
  rejected: 'Rejected – not in the library',
};

const mb = (bytes: number) =>
  (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0) + ' MB';

export function MediaUpload() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [loadError, setLoadError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await fetch('/api/v1/media-uploads', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (r.status !== 200) {
      setLoadError('Uploads could not be loaded.');
      return;
    }
    setLoadError('');
    setListing((await r.json()) as Listing);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  // Refresh while the worker is still checking something.
  const pending = listing?.uploads.some((u) => u.status === 'quarantined') ?? false;
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [pending, load]);

  const submit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (!file || progress !== null) return;
      setMessage('');
      setFailed(false);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/v1/media-uploads');
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) setProgress(Math.round((ev.loaded / ev.total) * 100));
      };
      xhr.onloadend = () => {
        setProgress(null);
        let errorMessage: string | undefined;
        try {
          errorMessage = (JSON.parse(xhr.responseText) as { error?: { message?: string } }).error
            ?.message;
        } catch {
          errorMessage = undefined;
        }
        if (xhr.status === 202) {
          setMessage(`“${file.name}” is in quarantine and will be checked shortly.`);
          setFile(null);
          if (input.current) input.current.value = '';
        } else {
          setFailed(true);
          setMessage(
            'Not uploaded: ' + (errorMessage ?? 'the upload failed (connection or size limit).'),
          );
        }
        void load();
      };
      xhr.send(file);
    },
    [file, progress, load],
  );

  const accept = listing?.formats.map((f) => f.mimeType).join(',') ?? '';
  const tooBig = !!(file && listing && file.size > listing.maxBytes);

  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin studio</span>
        </div>
      </header>
      <main className="container admin-view media-view">
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">Media library</p>
            <h1>Upload own media</h1>
          </div>
          <nav className="dashboard-nav" aria-label="Studio navigation">
            <Link href="/admin">Dashboard</Link>
            <Link href="/admin/media">Media search</Link>
          </nav>
        </div>
        <p className="muted">
          Files are checked by their content before they reach the library: format signature,
          streams, codecs, size and a decode test. Manipulated or damaged files are rejected and
          never used. Accepted files still need a rights review.
        </p>

        <form className="panel-card media-upload-form" onSubmit={submit}>
          <label htmlFor="media-file">File</label>
          <input
            id="media-file"
            ref={input}
            type="file"
            accept={accept}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setMessage('');
            }}
            aria-describedby="media-file-hint"
          />
          <p id="media-file-hint" className="muted">
            {listing
              ? `${listing.formats.map((f) => f.label).join(', ')} · up to ${mb(listing.maxBytes)} per file · ${mb(listing.usageBytes)} of ${mb(listing.quotaBytes)} used`
              : 'Loading limits…'}
          </p>
          {tooBig ? (
            <p className="auth-error" role="alert">
              This file is larger than {mb(listing!.maxBytes)}.
            </p>
          ) : null}
          <button
            className="button button-primary"
            type="submit"
            disabled={!file || tooBig || progress !== null}
          >
            {progress !== null ? `Uploading… ${progress} %` : 'Upload to quarantine'}
          </button>
          {progress !== null ? (
            <progress max={100} value={progress} aria-label="Upload progress" />
          ) : null}
          <p className={failed ? 'auth-error' : 'source-message'} role="status">
            {message}
          </p>
        </form>

        <section className="panel-card" aria-labelledby="uploads-heading">
          <h2 id="uploads-heading">Uploads</h2>
          {loadError ? (
            <p className="source-alert" role="alert">
              {loadError}
            </p>
          ) : !listing ? (
            <p className="muted loading">Loading uploads…</p>
          ) : listing.uploads.length === 0 ? (
            <p className="muted">No uploads yet.</p>
          ) : (
            <ul className="media-uploads">
              {listing.uploads.map((u) => (
                <li key={u.id} data-upload={u.id} data-status={u.status}>
                  <strong>{u.displayName}</strong>{' '}
                  <span className="media-badge" data-status={u.status}>
                    {STATUS[u.status]}
                  </span>
                  <p className="muted">
                    {u.format.toUpperCase()} · {mb(u.sizeBytes)}
                    {u.probe?.width && u.probe.height
                      ? ` · ${u.probe.width}×${u.probe.height}`
                      : ''}
                    {u.probe?.durationMs ? ` · ${(u.probe.durationMs / 1000).toFixed(1)} s` : ''}
                  </p>
                  {u.problems.length ? (
                    <p className="media-warning" data-problems={u.problems.join(',')}>
                      Reasons: {u.problems.map((p) => PROBLEMS[p] ?? p).join('; ')}.
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
