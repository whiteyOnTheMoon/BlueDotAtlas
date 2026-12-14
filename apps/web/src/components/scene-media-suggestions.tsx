'use client';

import { useCallback, useEffect, useState } from 'react';
import { addSuggestionToProject } from './media-add';

/**
 * Roadmap 108 (DEC-158): coverage and proposals per scene of the approved script. Footage and
 * still scenes compare the shots they need with the project's matching media; scenes with a
 * gap get their own search. Maps, charts, diagrams and timelines are built by the renderer.
 */
type Proposal = {
  rank: number;
  provider: string;
  providerAssetId: string;
  kind: string;
  title: string;
  score: number;
  reasons: string[];
  candidate: {
    width: number | null;
    height: number | null;
    publishedAt: string | null;
    originUrl: string | null;
    previewUrl: string | null;
  };
  library: { id: string; rightsStatus: string } | null;
};
type Scene = {
  segmentId: string;
  section: string;
  kind: string | null;
  subject: string | null;
  durationSeconds: number;
  skipped: 'generated' | 'no_intent' | null;
  shotsNeeded: number;
  matchingAssetIds: string[];
  usableAssetIds: string[];
  gap: number;
  queryIds: string[];
  proposals: Proposal[];
};
type Search = {
  locked: boolean;
  script: { version: number; approved: boolean } | null;
  run: {
    version: number;
    scriptVersion: number;
    queries: { id: string; text: string }[];
    outcomes: {
      providers: { provider: string; status: string; error?: { message?: string } }[];
    }[];
  } | null;
  stale: boolean;
  scenes: Scene[];
};

const REASONS: Record<string, string> = {
  several_queries: 'found by several searches',
  title_match: 'matches the motif',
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

export function SceneMediaSuggestions({
  projectId,
  readonly,
  onAdded,
}: {
  projectId: string;
  readonly: boolean;
  onAdded: () => void;
}) {
  const url = `/api/v1/projects/${projectId}/scene-media`;
  const [search, setSearch] = useState<Search | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) {
      setFailed(problemText(body));
      return;
    }
    setFailed('');
    setSearch(body as Search);
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run() {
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
        setNotice(`Scene search version ${(body as Search).run?.version} is ready.`);
      }
    } finally {
      setBusy(null);
    }
  }

  async function add(p: Proposal) {
    setBusy(p.provider + ':' + p.providerAssetId);
    setNotice('');
    try {
      const error = await addSuggestionToProject(projectId, p);
      setNotice(error ?? `“${p.title}” is in the library and approved for this project.`);
      if (!error) {
        await load();
        onAdded();
      }
    } finally {
      setBusy(null);
    }
  }

  const disabled = readonly || !!search?.locked || busy !== null;
  const r = search?.run ?? null;
  const searched = (search?.scenes ?? []).filter((s) => !s.skipped);
  const gaps = searched.filter((s) => s.gap > 0);
  const problems = [
    ...new Set(
      (r?.outcomes ?? []).flatMap((o) =>
        o.providers
          .filter((p) => p.status === 'error')
          .map((p) => `${PROVIDERS[p.provider] ?? p.provider}: ${p.error?.message ?? 'failed'}`),
      ),
    ),
  ];

  return (
    <section
      className="panel-card media-suggestions scene-media"
      aria-labelledby="scene-media-heading"
      data-scene-search-version={r?.version ?? 0}
    >
      <h3 id="scene-media-heading">Media per scene</h3>
      {failed ? <p role="alert">{failed}</p> : null}
      {search && !search.script?.approved ? (
        <p className="muted" data-scene-hint="script">
          Approve the script in step 5 to check which scenes still need footage.
        </p>
      ) : null}
      {busy === 'search' ? (
        <p role="status">Checking the scenes and searching for the gaps…</p>
      ) : null}
      {r ? (
        <p className="muted" data-scene-summary="">
          Scene search version {r.version} for script v{r.scriptVersion}: {searched.length}{' '}
          {searched.length === 1 ? 'scene needs' : 'scenes need'} footage or stills, {gaps.length}{' '}
          with a gap
          {search && search.scenes.length > searched.length
            ? ` · ${search.scenes.length - searched.length} built by the renderer (map, chart, diagram, timeline)`
            : ''}
        </p>
      ) : null}
      {search?.stale ? (
        <p className="media-warning" role="status">
          The approved script changed since this check. Check the scenes again.
        </p>
      ) : null}
      {problems.length ? (
        <p className="media-warning" data-provider-problems={problems.length}>
          Some searches failed: {problems.join('; ')}
        </p>
      ) : null}
      {search?.script?.approved ? (
        <button
          className="button button-secondary"
          type="button"
          disabled={disabled}
          onClick={() => void run()}
        >
          {r ? 'Check scenes again' : 'Check scenes and search for gaps'}
        </button>
      ) : null}
      {notice ? (
        <p role="status" className="muted">
          {notice}
        </p>
      ) : null}
      {searched.length ? (
        <ol className="scene-media-list">
          {searched.map((s) => (
            <li key={s.segmentId} data-scene={s.segmentId} data-gap={s.gap}>
              <h4>
                {s.section} · {s.kind}: {s.subject}
              </h4>
              <p className="muted">
                {s.durationSeconds.toFixed(1)} s · needs {s.shotsNeeded}{' '}
                {s.shotsNeeded === 1 ? 'shot' : 'shots'} · {s.matchingAssetIds.length} matching in
                the project ({s.usableAssetIds.length} with project rights)
              </p>
              <p className="media-badge" data-coverage={s.gap > 0 ? 'gap' : 'covered'}>
                {s.gap > 0 ? `Gap: ${s.gap} more ${s.gap === 1 ? 'shot' : 'shots'}` : 'Covered'}
              </p>
              {s.gap > 0 && !s.proposals.length ? (
                <p className="muted">No proposals found for this scene.</p>
              ) : null}
              {s.proposals.length ? (
                <ol className="media-grid media-suggestion-grid">
                  {s.proposals.map((p) => (
                    <li
                      key={p.rank}
                      className="media-card"
                      data-proposal={p.provider + ':' + p.providerAssetId}
                    >
                      {p.candidate.previewUrl ? (
                        <img
                          className="media-thumb"
                          src={p.candidate.previewUrl}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="media-thumb media-thumb-empty">No preview</div>
                      )}
                      <strong>{p.title}</strong>
                      <p className="muted">
                        {[
                          p.kind === 'video' ? 'Video' : 'Image',
                          PROVIDERS[p.provider] ?? p.provider,
                          p.candidate.width && p.candidate.height
                            ? `${p.candidate.width}×${p.candidate.height}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <p className="muted" data-score={p.score}>
                        Fit {p.score}/100: {p.reasons.map((x) => REASONS[x] ?? x).join(', ') || '—'}
                      </p>
                      {p.library ? (
                        <p className="media-badge" data-library="true">
                          In library
                        </p>
                      ) : null}
                      <button
                        className="button button-secondary"
                        type="button"
                        disabled={disabled}
                        aria-label={'Add to project: ' + p.title}
                        onClick={() => void add(p)}
                      >
                        Add to project
                      </button>
                    </li>
                  ))}
                </ol>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
