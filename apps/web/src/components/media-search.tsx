'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BrandMark } from './brand-mark';

/**
 * Roadmap 099: media search over the registered providers (098). Every result shows its
 * preview and its origin; details show the available resolutions and the provider's license
 * information, with a warning for suspected third-party material. "Add to library" imports
 * the item as UNREVIEWED: it stays blocked until the rights review (106) clears it.
 */
type Provider = {
  id: string;
  name: string;
  status: 'enabled' | 'disabled' | 'not_configured';
  termsUrl: string;
  termsSummary: string;
  termsCheckedOn: string;
};
type Library = { id: string; rightsStatus: string } | null;
type Candidate = {
  provider: string;
  providerAssetId: string;
  kind: string;
  title: string;
  creator: string | null;
  originUrl: string;
  publishedAt: string | null;
  preview: { url: string; videoUrl?: string | null } | null;
  library: Library;
};
type Outcome = {
  provider: string;
  status: string;
  count?: number;
  total?: number | null;
  error?: { message: string; transient: boolean };
};
type Details = Candidate & {
  description: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  renditions: {
    id: string;
    mimeType: string | null;
    width: number | null;
    height: number | null;
  }[];
  license: {
    licenseKind: string;
    licenseName: string | null;
    licenseUrl: string | null;
    attribution: string | null;
    notes: string[];
    thirdParty?: { flagged: boolean; holders: string[]; signals: string[] };
  };
};

const KIND_OPTIONS = [
  ['image', 'Images'],
  ['video', 'Videos'],
  ['audio', 'Audio'],
] as const;

const host = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};
const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : null;

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: response.status, body };
}
const errorText = (body: Record<string, unknown> | null, fallback: string) =>
  ((body?.error as { message?: string } | undefined)?.message ?? fallback) + '';

export function MediaSearch() {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [text, setText] = useState('');
  const [kinds, setKinds] = useState<string[]>(['image', 'video']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<{ candidates: Candidate[]; providers: Outcome[] } | null>(
    null,
  );
  const [details, setDetails] = useState<Details | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);

  useEffect(() => {
    void api('/api/v1/media-providers').then(({ status, body }) => {
      if (status === 200) setProviders((body?.providers as Provider[]) ?? []);
    });
  }, []);

  const names = new Map((providers ?? []).map((p) => [p.id, p.name]));

  const search = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      setBusy(true);
      setError(null);
      setDetails(null);
      const query = new URLSearchParams({ q: text.trim(), kinds: kinds.join(',') });
      const { status, body } = await api('/api/v1/media-search?' + query.toString());
      setBusy(false);
      if (status !== 200) {
        setResults(null);
        setError(errorText(body, 'The search failed.'));
        return;
      }
      setResults(body as { candidates: Candidate[]; providers: Outcome[] });
    },
    [text, kinds],
  );

  const open = useCallback(async (c: Candidate) => {
    setDetails(null);
    setDetailsError(null);
    setImported(null);
    const { status, body } = await api(
      `/api/v1/media-search/${c.provider}/${encodeURIComponent(c.providerAssetId)}`,
    );
    if (status === 200) setDetails(body as Details);
    else setDetailsError(errorText(body, 'Details could not be loaded.'));
  }, []);

  const add = useCallback(async (d: Details) => {
    const { status, body } = await api('/api/v1/media-assets/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: d.provider, providerAssetId: d.providerAssetId }),
    });
    if (status === 201) {
      const id = String(body?.id);
      setImported(
        'Added to the library as unreviewed: blocked for every use until the rights are reviewed.',
      );
      setDetails({ ...d, library: { id, rightsStatus: 'unreviewed' } });
      setResults((r) =>
        r
          ? {
              ...r,
              candidates: r.candidates.map((c) =>
                c.provider === d.provider && c.providerAssetId === d.providerAssetId
                  ? { ...c, library: { id, rightsStatus: 'unreviewed' } }
                  : c,
              ),
            }
          : r,
      );
    } else setImported(errorText(body, 'The item could not be added.'));
  }, []);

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
            <h1>Media search</h1>
          </div>
          <nav className="dashboard-nav" aria-label="Studio navigation">
            <Link href="/admin">Dashboard</Link>
            <Link href="/admin/media/upload">Upload own media</Link>
          </nav>
        </div>
        <p className="muted">
          Free, public or downloadable never means usable. Every item added here is blocked until
          its rights are reviewed and documented.
        </p>

        <section className="panel-card" aria-labelledby="media-providers-heading">
          <h2 id="media-providers-heading">Providers</h2>
          {providers === null ? (
            <p className="muted loading">Loading providers…</p>
          ) : (
            <ul className="media-providers">
              {providers.map((p) => (
                <li key={p.id} data-provider={p.id}>
                  <strong>{p.name}</strong>{' '}
                  <span className="media-badge" data-status={p.status}>
                    {p.status === 'enabled'
                      ? 'On'
                      : p.status === 'disabled'
                        ? 'Switched off'
                        : 'Needs API key'}
                  </span>
                  <p className="muted">
                    {p.termsSummary} Terms checked {p.termsCheckedOn}:{' '}
                    <a href={p.termsUrl} target="_blank" rel="noopener noreferrer">
                      usage terms
                    </a>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <form className="media-search-form panel-card" onSubmit={search} role="search">
          <label htmlFor="media-q">Search text</label>
          <input
            id="media-q"
            name="q"
            value={text}
            onChange={(e) => setText(e.target.value)}
            minLength={2}
            maxLength={200}
            required
          />
          <fieldset>
            <legend>Media types</legend>
            {KIND_OPTIONS.map(([id, label]) => (
              <label key={id} className="source-filter">
                <input
                  type="checkbox"
                  checked={kinds.includes(id)}
                  onChange={(e) =>
                    setKinds((k) => (e.target.checked ? [...k, id] : k.filter((x) => x !== id)))
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
          <button className="button button-primary" type="submit" disabled={busy || !kinds.length}>
            {busy ? 'Searching…' : 'Search'}
          </button>
        </form>

        {error ? (
          <p className="source-alert" role="alert">
            {error}
          </p>
        ) : null}

        {results ? (
          <section aria-labelledby="media-results-heading" className="media-results">
            <h2 id="media-results-heading">Results</h2>
            <ul className="media-outcomes" aria-label="Provider status">
              {results.providers.map((o) => (
                <li key={o.provider} data-outcome={o.status}>
                  {names.get(o.provider) ?? o.provider}:{' '}
                  {o.status === 'ok' ? (
                    `${o.count} shown${o.total ? ` of ${o.total}` : ''}`
                  ) : o.status === 'error' ? (
                    <span role="alert">
                      {o.error?.message}
                      {o.error?.transient ? ' Other providers are not affected.' : ''}
                    </span>
                  ) : o.status === 'disabled' ? (
                    'switched off'
                  ) : o.status === 'not_configured' ? (
                    'needs an API key'
                  ) : (
                    'no matching media types'
                  )}
                </li>
              ))}
            </ul>
            {results.candidates.length === 0 ? (
              <p className="muted">No media found.</p>
            ) : (
              <ul className="media-grid">
                {results.candidates.map((c) => (
                  <li
                    key={c.provider + c.providerAssetId}
                    className="media-card"
                    data-media-card={c.providerAssetId}
                    data-media-provider={c.provider}
                  >
                    {c.preview ? (
                      <img
                        className="media-thumb"
                        src={c.preview.url}
                        alt={'Preview: ' + c.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="media-thumb media-thumb-empty">No preview</div>
                    )}
                    <h3>{c.title}</h3>
                    <p className="muted">
                      {c.kind} · {names.get(c.provider) ?? c.provider}
                      {c.creator ? ' · ' + c.creator : ''}
                      {c.publishedAt ? ' · ' + day(c.publishedAt) : ''}
                    </p>
                    <p>
                      Origin:{' '}
                      <a href={c.originUrl} target="_blank" rel="noopener noreferrer">
                        {host(c.originUrl)}
                      </a>
                    </p>
                    {c.library ? (
                      <p className="media-badge" data-rights={c.library.rightsStatus}>
                        In library · rights {c.library.rightsStatus}
                      </p>
                    ) : null}
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => void open(c)}
                      aria-label={'Details: ' + c.title}
                    >
                      Details
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {detailsError ? (
          <p className="source-alert" role="alert">
            {detailsError}
          </p>
        ) : null}
        {details ? (
          <section
            className="panel-card media-details"
            aria-labelledby="media-details-heading"
            data-media-details={details.providerAssetId}
          >
            <h2 id="media-details-heading">{details.title}</h2>
            {details.preview ? (
              <img
                className="media-preview"
                src={details.preview.url}
                alt={'Preview: ' + details.title}
                referrerPolicy="no-referrer"
              />
            ) : null}
            <p>
              Origin:{' '}
              <a href={details.originUrl} target="_blank" rel="noopener noreferrer">
                {details.originUrl}
              </a>
            </p>
            <p className="muted">
              {details.kind}
              {details.width && details.height ? ` · ${details.width}×${details.height}` : ''}
              {details.durationMs ? ` · ${Math.round(details.durationMs / 1000)} s` : ''}
              {details.creator ? ' · ' + details.creator : ''}
            </p>
            {details.license.thirdParty?.flagged ? (
              <p className="media-warning" role="alert" data-third-party="true">
                <strong>Third-party material suspected</strong>
                {details.license.thirdParty.holders.length
                  ? ` (${details.license.thirdParty.holders.join(', ')})`
                  : ''}
                . It stays blocked until the rights holder’s terms are documented. Signs:{' '}
                {details.license.thirdParty.signals.join('; ')}.
              </p>
            ) : null}
            <h3>License information from the provider</h3>
            <p>
              {details.license.licenseName ?? 'No license stated'} ({details.license.licenseKind})
              {details.license.attribution ? ` · credit: ${details.license.attribution}` : ''}
            </p>
            <ul>
              {details.license.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <p className="muted">This is a hint for the rights review, not a clearance.</p>
            <h3>Available files</h3>
            <ul data-renditions>
              {details.renditions.map((r) => (
                <li key={r.id}>
                  {r.id}
                  {r.mimeType ? ' · ' + r.mimeType : ''}
                  {r.width && r.height ? ` · ${r.width}×${r.height}` : ''}
                </li>
              ))}
            </ul>
            {details.library ? (
              <p className="media-badge" data-rights={details.library.rightsStatus}>
                In library · rights {details.library.rightsStatus}
              </p>
            ) : (
              <button
                className="button button-primary"
                type="button"
                onClick={() => void add(details)}
              >
                Add to library (unreviewed)
              </button>
            )}
            {imported ? <p role="status">{imported}</p> : null}
          </section>
        ) : null}
      </main>
    </>
  );
}
