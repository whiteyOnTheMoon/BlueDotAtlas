'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MediaSuggestions } from './media-suggestions';
import { MediaCoverage } from './media-coverage';
import { MediaSelection } from './media-selection';
import { SceneMediaSuggestions } from './scene-media-suggestions';
import { PROJECT_RIGHTS_LABELS, ProjectMediaRights } from './project-media-rights';

/**
 * Roadmap 104: studio step 4 – the media gallery. Library assets as tiles with preview,
 * filters (text, provider, type, resolution, rights, decision), checkboxes with a selection
 * counter and bulk actions (approve, reject, remove for this project), plus a detail panel
 * with the large preview (video player for clips). A project decision is editorial: the
 * rights gate stays separate and is shown on every tile.
 */
type Rights = { usable: boolean; status: string; reasons: string[]; credit: string | null };
type Item = {
  id: string;
  provider: string;
  providerAssetId: string;
  kind: 'image' | 'video' | 'audio' | 'graphic';
  title: string;
  originUrl: string;
  creator: string | null;
  mimeType: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  previewUrl: string | null;
  license: { licenseName: string | null; attribution: string | null } | null;
  rights: { film: Rights };
  decision: 'approved' | 'rejected' | null;
  decisionNote: string | null;
  hasLibraryFile: boolean;
  cache: { status: string; reason: string | null } | null;
};
type Gallery = {
  locked: boolean;
  items: Item[];
  limit: number;
  providers: string[];
  totals: { approved: number; rejected: number };
  approvedRightsPending: number;
};
// Roadmap 106: effective project rights of the approved media.
type RightsList = {
  items: { asset: { id: string }; effective: { status: 'approved' | 'pending' | 'blocked' } }[];
  summary: { approved: number; pending: number; blocked: number };
};
type Filters = {
  q: string;
  provider: string;
  kind: string;
  resolution: string;
  rights: string;
  decision: string;
};

const EMPTY: Filters = { q: '', provider: '', kind: '', resolution: '', rights: '', decision: '' };
const PROVIDER_NAMES: Record<string, string> = {
  nasa_images: 'NASA Image and Video Library',
  wikimedia_commons: 'Wikimedia Commons',
  own_upload: 'Own uploads',
};
const KIND_LABELS = { image: 'Image', video: 'Video', audio: 'Audio', graphic: 'Graphic' };
const RIGHTS_LABELS: Record<string, string> = {
  cleared: 'Rights cleared',
  unreviewed: 'Rights not reviewed',
  blocked: 'Rights blocked',
  rejected: 'Rights rejected',
};
const DECISION_LABELS = { approved: 'Approved', rejected: 'Rejected' };
// Roadmap 105: the provider file's local cache.
const CACHE_LABELS: Record<string, string> = {
  requested: 'Fetching to cache',
  downloaded: 'Checking file',
  ready: 'In local cache',
  failed: 'Cache failed',
  expired: 'Cache expired',
};

const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';

function resolution(w: number | null, h: number | null) {
  if (!w || !h) return null;
  const edge = Math.min(w, h);
  return edge >= 2160 ? '4K' : edge >= 1080 ? '1080p' : edge >= 720 ? '720p' : 'SD';
}
function duration(ms: number | null) {
  if (!ms) return null;
  const s = Math.max(1, Math.round(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
const fileUrl = (id: string) => '/api/v1/media-assets/' + id + '/file';

function Thumb({ item }: { item: Item }) {
  if (item.hasLibraryFile && item.kind === 'video') {
    return (
      <video
        className="media-thumb"
        src={fileUrl(item.id) + '#t=0.5'}
        muted
        preload="metadata"
        aria-label={'Preview: ' + item.title}
      />
    );
  }
  const src = item.hasLibraryFile && item.kind !== 'audio' ? fileUrl(item.id) : item.previewUrl;
  if (src) {
    return (
      <img
        className="media-thumb"
        src={src}
        alt={'Preview: ' + item.title}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <div className="media-thumb media-thumb-empty">
      {item.kind === 'audio' ? 'Audio' : 'No preview'}
    </div>
  );
}

function DetailPreview({ item }: { item: Item }) {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  useEffect(() => {
    setVideoUrl(null);
    if (item.hasLibraryFile || item.kind !== 'video') return;
    // Provider clips: the details carry a short preview rendition (098).
    const controller = new AbortController();
    fetch(
      '/api/v1/media-search/' +
        encodeURIComponent(item.provider) +
        '/' +
        encodeURIComponent(item.providerAssetId),
      { signal: controller.signal },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { preview?: { videoUrl?: string | null } | null } | null) =>
        setVideoUrl(d?.preview?.videoUrl ?? null),
      )
      .catch(() => undefined);
    return () => controller.abort();
  }, [item]);
  if (item.kind === 'video' && (item.hasLibraryFile || videoUrl)) {
    return (
      <video
        className="media-preview"
        src={item.hasLibraryFile ? fileUrl(item.id) : videoUrl!}
        controls
        preload="metadata"
        aria-label={'Video preview: ' + item.title}
      />
    );
  }
  if (item.kind === 'audio' && item.hasLibraryFile) {
    return <audio src={fileUrl(item.id)} controls aria-label={'Audio preview: ' + item.title} />;
  }
  const src = item.hasLibraryFile ? fileUrl(item.id) : item.previewUrl;
  return src ? (
    <img
      className="media-preview"
      src={src}
      alt={'Preview: ' + item.title}
      referrerPolicy="no-referrer"
    />
  ) : (
    <p className="muted">No preview available.</p>
  );
}

export function MediaGallery({ projectId, readonly }: { projectId: string; readonly: boolean }) {
  const base = '/api/v1/projects/' + projectId + '/media';
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [gallery, setGallery] = useState<Gallery | null>(null);
  const [failed, setFailed] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [rights, setRights] = useState<RightsList | null>(null);
  const request = useRef(0);

  const load = useCallback(
    async (f: Filters) => {
      const id = ++request.current;
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(f)) if (v.trim()) params.set(k, v.trim());
      try {
        const res = await fetch(base + (params.size ? '?' + params : ''), { cache: 'no-store' });
        const body = await res.json().catch(() => null);
        if (id !== request.current) return;
        if (!res.ok) {
          setFailed(problemText(body));
          return;
        }
        setFailed('');
        setGallery(body as Gallery);
        const r = await fetch(`/api/v1/projects/${projectId}/media-rights`, { cache: 'no-store' });
        if (id === request.current && r.ok) setRights((await r.json()) as RightsList);
      } catch {
        if (id === request.current) setFailed('The media library could not be loaded.');
      }
    },
    [base, projectId],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(filters), filters.q ? 300 : 0);
    return () => clearTimeout(t);
  }, [filters, load]);

  const items = gallery?.items ?? [];
  const pendingCache = items.some(
    (i) => i.cache?.status === 'requested' || i.cache?.status === 'downloaded',
  );
  useEffect(() => {
    if (!pendingCache) return;
    // Roadmap 105: follow the fetch queue until the files are checked.
    const t = setInterval(() => void load(filters), 5000);
    return () => clearInterval(t);
  }, [pendingCache, filters, load]);
  const visibleSelected = items.filter((i) => selected.has(i.id));
  const disabled = readonly || !!gallery?.locked || busy;
  const detail = items.find((i) => i.id === detailId) ?? null;
  const projectRights = new Map(
    (rights?.items ?? []).map((r) => [r.asset.id, r.effective.status] as const),
  );

  const set = (key: keyof Filters) => (value: string) =>
    setFilters((f) => ({ ...f, [key]: value }));
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function requestCache(id: string) {
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch('/api/v1/media-cache', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ assetIds: [id] }),
      });
      const body = await res.json().catch(() => null);
      setNotice(res.ok ? 'The file is queued for the local cache.' : problemText(body));
      if (res.ok) await load(filters);
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: 'approved' | 'rejected' | 'remove', ids: string[]) {
    if (!ids.length) return;
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch(base, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          assetIds: ids,
          decision,
          ...(decision !== 'remove' && note.trim() ? { note: note.trim() } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice(problemText(body));
        return;
      }
      const n = ids.length;
      const what = n === 1 ? '1 asset' : n + ' assets';
      setNotice(
        decision === 'approved'
          ? what + ' approved for this project.'
          : decision === 'rejected'
            ? what + ' rejected for this project.'
            : what + ' removed from this project.',
      );
      setSelected(new Set());
      setNote('');
      await load(filters);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="media-gallery" aria-labelledby="media-gallery-heading">
      <h3 id="media-gallery-heading">Media for this project</h3>
      <p className="muted">
        Pick clips and stills from the library. Approving is an editorial choice for this project;
        an asset is only used in the film once its rights are cleared.{' '}
        <Link href="/admin/media">Search providers</Link> ·{' '}
        <Link href="/admin/media/upload">Upload own media</Link>
      </p>
      <MediaSuggestions
        projectId={projectId}
        readonly={readonly}
        onAdded={() => void load(filters)}
      />
      <SceneMediaSuggestions
        projectId={projectId}
        readonly={readonly}
        onAdded={() => void load(filters)}
      />
      <MediaCoverage
        projectId={projectId}
        readonly={readonly}
        refreshToken={gallery}
        rightsToken={rights}
      />
      <MediaSelection projectId={projectId} readonly={readonly} refreshToken={rights} />
      <form
        className="media-gallery-filters"
        role="search"
        aria-label="Filter the media library"
        onSubmit={(e) => e.preventDefault()}
      >
        <label>
          Search library
          <input
            type="search"
            value={filters.q}
            maxLength={100}
            onChange={(e) => set('q')(e.target.value)}
          />
        </label>
        <label>
          Provider
          <select value={filters.provider} onChange={(e) => set('provider')(e.target.value)}>
            <option value="">All providers</option>
            {(gallery?.providers ?? []).map((p) => (
              <option key={p} value={p}>
                {PROVIDER_NAMES[p] ?? p}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select value={filters.kind} onChange={(e) => set('kind')(e.target.value)}>
            <option value="">All types</option>
            {Object.entries(KIND_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Resolution
          <select value={filters.resolution} onChange={(e) => set('resolution')(e.target.value)}>
            <option value="">Any resolution</option>
            <option value="hd">720p or more</option>
            <option value="full_hd">1080p or more</option>
            <option value="uhd">4K or more</option>
          </select>
        </label>
        <label>
          Rights
          <select value={filters.rights} onChange={(e) => set('rights')(e.target.value)}>
            <option value="">Any rights status</option>
            <option value="cleared">Cleared for the film</option>
            <option value="unreviewed">Not reviewed</option>
            <option value="blocked">Blocked</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <label>
          Decision
          <select value={filters.decision} onChange={(e) => set('decision')(e.target.value)}>
            <option value="">Any decision</option>
            <option value="open">Not decided</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
      </form>

      {failed ? (
        <p className="source-alert" role="alert">
          {failed}
        </p>
      ) : null}
      {gallery ? (
        <p className="muted" data-gallery-totals="">
          {gallery.totals.approved} approved · {gallery.totals.rejected} rejected for this project
          {gallery.approvedRightsPending
            ? ` · ${gallery.approvedRightsPending} approved still wait for a rights clearance`
            : ''}
          {rights
            ? ` · project rights: ${rights.summary.approved} approved, ${rights.summary.pending} pending, ${rights.summary.blocked} blocked`
            : ''}
          {gallery.locked ? ' · locked while the project is in review, approved or archived' : ''}
        </p>
      ) : null}

      <div className="media-gallery-actions" aria-label="Selection">
        <strong data-selected-count={visibleSelected.length}>
          {visibleSelected.length} selected
        </strong>
        <label>
          Note (optional)
          <input
            type="text"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            disabled={disabled}
          />
        </label>
        <button
          className="button button-primary"
          type="button"
          disabled={disabled || !visibleSelected.length}
          onClick={() =>
            void decide(
              'approved',
              visibleSelected.map((i) => i.id),
            )
          }
        >
          Approve selected
        </button>
        <button
          className="button button-secondary"
          type="button"
          disabled={disabled || !visibleSelected.length}
          onClick={() =>
            void decide(
              'rejected',
              visibleSelected.map((i) => i.id),
            )
          }
        >
          Reject selected
        </button>
        <button
          className="button button-secondary"
          type="button"
          disabled={disabled || !visibleSelected.some((i) => i.decision)}
          onClick={() =>
            void decide(
              'remove',
              visibleSelected.filter((i) => i.decision).map((i) => i.id),
            )
          }
        >
          Remove from project
        </button>
        <button
          className="button button-secondary"
          type="button"
          disabled={!selected.size}
          onClick={() => setSelected(new Set())}
        >
          Clear selection
        </button>
      </div>
      <p role="status" className="muted">
        {notice}
      </p>

      {!gallery && !failed ? <p className="muted loading">Loading the media library…</p> : null}
      {gallery && !items.length ? <p className="muted">No media matches these filters.</p> : null}
      {items.length ? (
        <ul className="media-grid" aria-label="Media library">
          {items.map((item) => (
            <li
              key={item.id}
              className="media-card"
              data-asset={item.id}
              data-decision={item.decision ?? 'open'}
              data-selected={selected.has(item.id) ? 'true' : 'false'}
            >
              <Thumb item={item} />
              <label className="media-select">
                <input
                  type="checkbox"
                  checked={selected.has(item.id)}
                  onChange={() => toggle(item.id)}
                />
                <span>{item.title}</span>
              </label>
              <p className="muted">
                {[
                  KIND_LABELS[item.kind],
                  PROVIDER_NAMES[item.provider] ?? item.provider,
                  resolution(item.width, item.height),
                  duration(item.durationMs),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p className="media-badge" data-rights={item.rights.film.status}>
                {RIGHTS_LABELS[item.rights.film.status] ?? item.rights.film.status}
              </p>
              {item.decision ? (
                <p className="media-badge" data-project-decision={item.decision}>
                  {DECISION_LABELS[item.decision]}
                </p>
              ) : null}
              {item.decision === 'approved' && projectRights.has(item.id) ? (
                <p className="media-badge" data-project-rights={projectRights.get(item.id)}>
                  {PROJECT_RIGHTS_LABELS[projectRights.get(item.id)!]}
                </p>
              ) : null}
              {item.cache ? (
                <p className="media-badge" data-cache={item.cache.status}>
                  {CACHE_LABELS[item.cache.status] ?? item.cache.status}
                </p>
              ) : null}
              <button
                className="button button-secondary"
                type="button"
                aria-label={'Details: ' + item.title}
                aria-expanded={detailId === item.id}
                onClick={() => setDetailId(detailId === item.id ? null : item.id)}
              >
                Details
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {gallery && items.length >= gallery.limit ? (
        <p className="muted">Showing the newest {gallery.limit}; narrow the filters to see more.</p>
      ) : null}

      {detail ? (
        <section
          className="panel-card media-details"
          aria-labelledby="media-gallery-detail-heading"
          data-gallery-detail={detail.id}
        >
          <h3 id="media-gallery-detail-heading">{detail.title}</h3>
          <DetailPreview item={detail} />
          <p className="muted">
            {[
              KIND_LABELS[detail.kind],
              PROVIDER_NAMES[detail.provider] ?? detail.provider,
              detail.width && detail.height ? `${detail.width}×${detail.height}` : null,
              duration(detail.durationMs),
              detail.creator,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p>
            License: {detail.license?.licenseName ?? 'not documented'}
            {detail.license?.attribution ? ' · Credit: ' + detail.license.attribution : ''}
          </p>
          <p className="media-badge" data-rights={detail.rights.film.status}>
            Film: {RIGHTS_LABELS[detail.rights.film.status] ?? detail.rights.film.status}
          </p>
          {detail.decisionNote ? <p>Note: {detail.decisionNote}</p> : null}
          {detail.provider !== 'own_upload' ? (
            <p data-cache-detail={detail.cache?.status ?? 'none'}>
              Local cache:{' '}
              {detail.cache
                ? (CACHE_LABELS[detail.cache.status] ?? detail.cache.status) +
                  (detail.cache.reason ? ' (' + detail.cache.reason.replace(/_/g, ' ') + ')' : '')
                : 'not requested (approving fetches it)'}
              {!detail.cache || ['failed', 'expired'].includes(detail.cache.status) ? (
                <>
                  {' '}
                  <button
                    className="button button-secondary"
                    type="button"
                    disabled={disabled}
                    onClick={() => void requestCache(detail.id)}
                  >
                    Fetch to local cache
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
          {detail.provider !== 'own_upload' ? (
            <p>
              Origin:{' '}
              <a href={detail.originUrl} target="_blank" rel="noopener noreferrer">
                {new URL(detail.originUrl).hostname}
              </a>
            </p>
          ) : null}
          {detail.decision === 'approved' ? (
            <ProjectMediaRights
              key={detail.id}
              projectId={projectId}
              assetId={detail.id}
              disabled={disabled}
              onChanged={() => void load(filters)}
            />
          ) : null}
          <div className="media-gallery-detail-actions">
            <button
              className="button button-primary"
              type="button"
              disabled={disabled || detail.decision === 'approved'}
              onClick={() => void decide('approved', [detail.id])}
            >
              Approve for this project
            </button>
            <button
              className="button button-secondary"
              type="button"
              disabled={disabled || detail.decision === 'rejected'}
              onClick={() => void decide('rejected', [detail.id])}
            >
              Reject for this project
            </button>
            {detail.decision ? (
              <button
                className="button button-secondary"
                type="button"
                disabled={disabled}
                onClick={() => void decide('remove', [detail.id])}
              >
                Remove from project
              </button>
            ) : null}
            <button
              className="button button-secondary"
              type="button"
              onClick={() => setDetailId(null)}
            >
              Close details
            </button>
          </div>
        </section>
      ) : null}
    </section>
  );
}
