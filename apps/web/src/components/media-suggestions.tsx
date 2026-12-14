'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Roadmap 107 (DEC-157): suggestions from the selected topic, before any script scene
 * exists. The first visit after a topic selection runs the search once; every run is a new
 * version. "Add to project" imports the item (unreviewed rights, 099) and approves it for the
 * project (104); rights still need the review of 106.
 */
type Suggestion = {
  rank: number;
  provider: string;
  providerAssetId: string;
  kind: string;
  title: string;
  score: number;
  reasons: string[];
  queryIds: string[];
  candidate: {
    creator: string | null;
    originUrl: string | null;
    publishedAt: string | null;
    width: number | null;
    height: number | null;
    durationMs: number | null;
    previewUrl: string | null;
  };
  library: { id: string; rightsStatus: string } | null;
};
type Outcome = {
  queryId: string;
  providers: { provider: string; status: string; count?: number; error?: { message?: string } }[];
};
type Search = {
  topicKey: string | null;
  snapshotVersion: number | null;
  locked: boolean;
  stale: boolean;
  run: {
    version: number;
    snapshotVersion: number;
    plan: {
      queries: { id: string; text: string; purpose: string; reason: string }[];
      place: string | null;
      event: string | null;
      window: { from: number; to: number } | null;
    };
    outcomes: Outcome[];
    createdAt: string;
  } | null;
  results: Suggestion[];
  versions: { version: number }[];
};

const REASONS: Record<string, string> = {
  several_queries: 'found by several searches',
  title_match: 'matches the topic',
  place_match: 'mentions the place',
  event_match: 'shows the event type',
  full_hd: 'Full HD',
  hd: 'HD',
  low_resolution: 'low resolution',
  landscape: 'landscape',
  portrait: 'portrait',
  in_time_window: 'from the time of the event',
  outside_time_window: 'from another year',
  video: 'moving footage',
};
const PROVIDERS: Record<string, string> = {
  nasa_images: 'NASA Image and Video Library',
  wikimedia_commons: 'Wikimedia Commons',
};
const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';

export function MediaSuggestions({
  projectId,
  readonly,
  onAdded,
}: {
  projectId: string;
  readonly: boolean;
  onAdded: () => void;
}) {
  const url = `/api/v1/projects/${projectId}/media-suggestions`;
  const [search, setSearch] = useState<Search | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState<'search' | string | null>(null);
  const [notice, setNotice] = useState('');
  const auto = useRef(false);

  const load = useCallback(async () => {
    const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) {
      setFailed(problemText(body));
      return null;
    }
    setFailed('');
    setSearch(body as Search);
    return body as Search;
  }, [url]);

  const run = useCallback(async () => {
    setBusy('search');
    setNotice('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) setNotice(problemText(body));
      else {
        setSearch(body as Search);
        setNotice(`Search version ${(body as Search).run?.version} is ready.`);
      }
    } finally {
      setBusy(null);
    }
  }, [url]);

  useEffect(() => {
    void load().then((s) => {
      // The first visit after the topic selection searches once by itself.
      if (s && !s.run && s.snapshotVersion && !s.locked && !readonly && !auto.current) {
        auto.current = true;
        void run();
      }
    });
  }, [load, run, readonly]);

  async function add(s: Suggestion) {
    setBusy(s.provider + ':' + s.providerAssetId);
    setNotice('');
    try {
      let assetId = s.library?.id ?? null;
      if (!assetId) {
        const res = await fetch('/api/v1/media-assets/import', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ provider: s.provider, providerAssetId: s.providerAssetId }),
        });
        const body = await res.json().catch(() => null);
        if (res.status === 409 && body?.error?.code === 'duplicate') assetId = body.error.field;
        else if (!res.ok) {
          setNotice(problemText(body));
          return;
        } else assetId = (body as { id: string }).id;
      }
      const res = await fetch(`/api/v1/projects/${projectId}/media`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ assetIds: [assetId], decision: 'approved' }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice(problemText(body));
        return;
      }
      setNotice(`“${s.title}” is in the library and approved for this project.`);
      await load();
      onAdded();
    } finally {
      setBusy(null);
    }
  }

  const disabled = readonly || !!search?.locked || busy !== null;
  const r = search?.run ?? null;
  const problems = (r?.outcomes ?? []).flatMap((o) =>
    o.providers
      .filter((p) => p.status === 'error')
      .map((p) => `${PROVIDERS[p.provider] ?? p.provider}: ${p.error?.message ?? 'failed'}`),
  );

  return (
    <section
      className="panel-card media-suggestions"
      aria-labelledby="media-suggestions-heading"
      data-search-version={r?.version ?? 0}
    >
      <h3 id="media-suggestions-heading">Suggestions from the topic</h3>
      {failed ? <p role="alert">{failed}</p> : null}
      {search && !search.topicKey ? (
        <p className="muted">Select a topic in step 3 to get media suggestions.</p>
      ) : null}
      {busy === 'search' ? (
        <p role="status">Searching the media providers for the selected topic…</p>
      ) : null}
      {r ? (
        <>
          <p className="muted">
            Search version {r.version} from topic snapshot v{r.snapshotVersion}
            {r.plan.place ? ' · place: ' + r.plan.place : ''}
            {r.plan.event ? ' · event: ' + r.plan.event : ''}
            {r.plan.window
              ? ' · time: ' +
                (r.plan.window.from === r.plan.window.to
                  ? r.plan.window.from
                  : r.plan.window.from + '–' + r.plan.window.to)
              : ''}
          </p>
          <ul className="media-suggestion-queries" aria-label="Search terms">
            {r.plan.queries.map((q) => (
              <li key={q.id} title={q.reason} data-query={q.id}>
                {q.text}
              </li>
            ))}
          </ul>
          {search?.stale ? (
            <p className="media-warning" role="status">
              The topic changed since this search. Search again for current suggestions.
            </p>
          ) : null}
          {problems.length ? (
            <p className="media-warning" data-provider-problems={problems.length}>
              Some searches failed: {[...new Set(problems)].join('; ')}
            </p>
          ) : null}
        </>
      ) : null}
      {search?.snapshotVersion ? (
        <button
          className="button button-secondary"
          type="button"
          disabled={disabled}
          onClick={() => void run()}
        >
          {r ? 'Search again' : 'Search media for this topic'}
        </button>
      ) : null}
      {notice ? (
        <p role="status" className="muted">
          {notice}
        </p>
      ) : null}
      {r && !search?.results.length ? (
        <p className="muted">No suggestions found. Try the provider search.</p>
      ) : null}
      {search?.results.length ? (
        <ol className="media-grid media-suggestion-grid">
          {search.results.map((s) => (
            <li
              key={s.rank}
              className="media-card"
              data-suggestion={s.provider + ':' + s.providerAssetId}
              data-in-library={s.library ? 'true' : 'false'}
            >
              {s.candidate.previewUrl ? (
                <img
                  className="media-thumb"
                  src={s.candidate.previewUrl}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="media-thumb media-thumb-empty">No preview</div>
              )}
              <strong>{s.title}</strong>
              <p className="muted">
                {[
                  s.kind === 'video' ? 'Video' : 'Image',
                  PROVIDERS[s.provider] ?? s.provider,
                  s.candidate.width && s.candidate.height
                    ? `${s.candidate.width}×${s.candidate.height}`
                    : null,
                  s.candidate.publishedAt ? s.candidate.publishedAt.slice(0, 4) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p className="muted" data-score={s.score}>
                Fit {s.score}/100: {s.reasons.map((x) => REASONS[x] ?? x).join(', ') || '—'}
              </p>
              {s.candidate.originUrl ? (
                <a href={s.candidate.originUrl} target="_blank" rel="noopener noreferrer">
                  Source page<span className="visually-hidden">: {s.title}</span>
                </a>
              ) : null}
              {s.library ? (
                <p className="media-badge" data-library="true">
                  In library
                </p>
              ) : null}
              <button
                className="button button-secondary"
                type="button"
                disabled={disabled}
                aria-label={'Add to project: ' + s.title}
                onClick={() => void add(s)}
              >
                Add to project
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
