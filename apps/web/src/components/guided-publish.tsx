'use client';

import '@fontsource/space-grotesk/700.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { YoutubeUploadPanel } from './youtube-upload';
import { brandBackground, canvasJpeg, drawThumbnail, grabFrame } from '../lib/publish-thumbnail';

/**
 * Roadmap 141 (DEC-188): wizard step 8, the publish package. Title, description (summary,
 * chapters, sources, media credits) and tags are proposed from the finished film and can be
 * edited; the thumbnail is drawn from a frame of the film in the approved template. "Approve
 * package" stores everything as the version for the upload. Only YouTube's own hard limits
 * block; everything else is the editor's call. The private YouTube upload (140) follows below; nothing is made public here.
 */

type Render = {
  jobId: string;
  durationMs: number | null;
  mediaUrl: string;
  downloadUrl: string;
};
type Saved = {
  version: number;
  title: string;
  description: string;
  tags: string[];
  thumbnailId: string | null;
  thumbnailUrl: string | null;
  status: 'draft' | 'approved';
  current: boolean;
};
type Proposal = {
  title: string;
  description: string;
  tags: string[];
  chapters: { start: number; title: string }[];
  sources: { publisher: string; url: string }[];
  credits: { title: string; line: string; url: string }[];
};
type State = { render: Render | null; proposal: Proposal | null; saved: Saved | null };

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
const bytes = (s: string) => new Blob([s]).size;
const tagChars = (tags: string[]) =>
  tags.reduce((n, t, i) => n + t.length + (t.includes(' ') ? 2 : 0) + (i ? 1 : 0), 0);
const parseTags = (s: string) => [
  ...new Set(
    s
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  ),
];
const FRAME_SHARES = [0.18, 0.42, 0.66];

export function GuidedPublish({
  projectId,
  readonly,
  onApproved,
}: {
  projectId: string;
  readonly: boolean;
  onApproved: () => Promise<void>;
}) {
  const base = '/api/v1/projects/' + projectId + '/publish';
  const [state, setState] = useState<State | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [frames, setFrames] = useState<{ share: number; url: string; canvas: HTMLCanvasElement }[]>(
    [],
  );
  const [frame, setFrame] = useState(0);
  const [noFrames, setNoFrames] = useState(false);
  // A saved thumbnail stays until the editor picks another frame or changes the title.
  const [redraw, setRedraw] = useState(false);
  const [thumb, setThumb] = useState<{ url: string; blob: Blob; key: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const video = useRef<HTMLVideoElement | null>(null);

  const load = useCallback(async () => {
    const r = await call(base);
    const next: State = {
      render: (r.body?.render as Render | null) ?? null,
      proposal: (r.body?.proposal as Proposal | undefined) ?? null,
      saved: (r.body?.saved as Saved | null) ?? null,
    };
    setState(next);
    const texts = next.saved?.current ? next.saved : next.proposal;
    if (texts) {
      setTitle(texts.title);
      setDescription(texts.description);
      setTags(texts.tags.join(', '));
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  // Three candidate frames of the film for the thumbnail picture.
  const grabFrames = useCallback(async () => {
    const v = video.current;
    const r = state?.render;
    if (!v || !r) return;
    const seconds = (r.durationMs ?? 0) / 1000 || v.duration || 60;
    const out: typeof frames = [];
    for (const share of FRAME_SHARES) {
      try {
        const canvas = await grabFrame(v, seconds * share);
        const small = document.createElement('canvas');
        small.width = 320;
        small.height = 180;
        small.getContext('2d')!.drawImage(canvas, 0, 0, 320, 180);
        out.push({ share, canvas, url: small.toDataURL('image/jpeg', 0.7) });
      } catch {
        // A frame that cannot be read is left out.
      }
    }
    if (out.length) {
      setNoFrames(false);
      setFrames(out);
    } else applyBrandBackground();
  }, [state?.render]);

  // A browser that cannot decode the film still gets a thumbnail: the brand background.
  function applyBrandBackground() {
    const canvas = brandBackground();
    const small = document.createElement('canvas');
    small.width = 320;
    small.height = 180;
    small.getContext('2d')!.drawImage(canvas, 0, 0, 320, 180);
    setNoFrames(true);
    setFrames([{ share: -1, canvas, url: small.toDataURL('image/jpeg', 0.7) }]);
  }
  useEffect(() => {
    if (!state?.render || frames.length) return;
    const t = setTimeout(() => {
      if (!video.current || video.current.readyState < 2) applyBrandBackground();
    }, 12_000);
    return () => clearTimeout(t);
  }, [state?.render, frames.length]);

  // The thumbnail follows the chosen frame and the title.
  useEffect(() => {
    const f = frames[frame];
    const keepSaved = !!state?.saved?.current && !!state.saved.thumbnailId && !redraw;
    if (!f || !title.trim() || keepSaved) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const c = await drawThumbnail(f.canvas, title.trim());
      const blob = await canvasJpeg(c);
      if (!cancelled)
        setThumb((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(blob), blob, key: `${frame}:${title.trim()}` };
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [frames, frame, title, redraw, state?.saved]);

  async function approve() {
    if (!state?.render) return;
    setBusy('approve');
    setError('');
    setNotice('');
    try {
      let thumbnailId = state.saved?.current ? state.saved.thumbnailId : null;
      if (thumb) {
        const res = await fetch(base + '/thumbnail', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'image/jpeg' },
          body: thumb.blob,
        }).catch(() => null);
        const body = (await res?.json().catch(() => null)) as Record<string, unknown> | null;
        if (res?.status !== 201) {
          setError(problemText(body, 'The thumbnail could not be saved.'));
          return;
        }
        thumbnailId = body?.id as string;
      }
      if (!thumbnailId) {
        setError('The thumbnail is still being drawn; try again in a moment.');
        return;
      }
      const r = await call(base, 'POST', {
        title: title.trim(),
        description: description.trim(),
        tags: parseTags(tags),
        thumbnailId,
        approve: true,
        expectedVersion: state.saved?.version ?? 0,
      });
      if (r.status !== 201) {
        setError(problemText(r.body, 'The package could not be approved.'));
        return;
      }
      setThumb(null);
      setRedraw(false);
      setNotice('Package approved. It is ready for the YouTube upload.');
      await load();
      await onApproved();
    } finally {
      setBusy('');
    }
  }

  if (!state)
    return (
      <p role="status" className="loading">
        Loading the publish package…
      </p>
    );
  if (!state.render || !state.proposal)
    return (
      <p data-publish-no-render>Generate the video first (step 7); the package describes it.</p>
    );

  const r = state.render;
  const tagList = parseTags(tags);
  const limits = [
    title.trim().length > 100 ? 'The title is longer than 100 characters.' : '',
    !title.trim() ? 'The title is empty.' : '',
    bytes(description) > 5000 ? 'The description is longer than 5000 bytes.' : '',
    /[<>]/.test(title + description + tags) ? 'YouTube does not allow < or >.' : '',
    tagChars(tagList) > 500 ? 'The tags are longer than 500 characters in all.' : '',
  ].filter(Boolean);
  const approved = state.saved?.current && state.saved.status === 'approved';
  const changed =
    !state.saved?.current ||
    state.saved.title !== title.trim() ||
    state.saved.description !== description.trim() ||
    state.saved.tags.join(',') !== tagList.join(',') ||
    !!thumb;
  const shownThumb = thumb?.url ?? (state.saved?.current ? state.saved.thumbnailUrl : null);

  return (
    <>
      <p className="muted">
        The package is built from the finished film: title, a summary, chapters from the scene
        times, the sources of the facts it states and the credits of every picture it shows. Edit
        anything, choose the thumbnail picture, then approve. Affiliate links go at the end of the
        description. The upload to YouTube is private; you make the video public in YouTube Studio.
      </p>
      <div
        className="guided-result guided-publish"
        data-guided-publish
        data-publish-approved={String(!!approved && !changed)}
      >
        <div className="guided-publish-media">
          <video
            ref={video}
            src={r.mediaUrl}
            controls
            preload="auto"
            muted
            playsInline
            onLoadedData={() => void grabFrames()}
            onError={() => applyBrandBackground()}
            aria-label="The finished film"
          />
          <a className="button button-secondary" href={r.downloadUrl} data-publish-download>
            Download MP4 (1920×1080)
          </a>
        </div>

        <h3>Thumbnail</h3>
        {frames.length ? (
          <div className="guided-frames" role="radiogroup" aria-label="Thumbnail picture">
            {frames.map((f, i) => (
              <button
                key={f.share}
                type="button"
                role="radio"
                aria-checked={i === frame}
                className="guided-frame"
                onClick={() => {
                  setFrame(i);
                  setRedraw(true);
                }}
                data-thumb-frame={i}
              >
                <img
                  src={f.url}
                  alt={
                    f.share < 0
                      ? 'Brand background'
                      : `Frame at ${Math.round(f.share * 100)} % of the film`
                  }
                />
              </button>
            ))}
          </div>
        ) : (
          <p role="status" className="loading">
            Reading frames of the film…
          </p>
        )}
        {noFrames ? (
          <p className="muted" data-thumb-no-frames>
            This browser cannot read frames of the film, so the thumbnail uses the brand background.
            Open this step in another browser to pick a frame of the film.
          </p>
        ) : null}
        {shownThumb ? (
          <img
            className="guided-thumbnail"
            src={shownThumb}
            alt="Thumbnail preview"
            width={640}
            height={360}
            data-thumb-ready={thumb ? 'new' : 'saved'}
          />
        ) : null}

        <label htmlFor="publish-title">
          Title <span className="muted">({title.trim().length}/100)</span>
        </label>
        <input
          id="publish-title"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            setRedraw(true);
          }}
          disabled={readonly}
          data-publish-title
        />
        <label htmlFor="publish-description">
          Description <span className="muted">({bytes(description)}/5000 bytes)</span>
        </label>
        <textarea
          id="publish-description"
          rows={14}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={readonly}
          data-publish-description
        />
        <label htmlFor="publish-tags">
          Tags, separated by commas{' '}
          <span className="muted">({tagChars(tagList)}/500 characters)</span>
        </label>
        <input
          id="publish-tags"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          disabled={readonly}
          data-publish-tags
        />
        {state.proposal.chapters.length < 3 ? (
          <ul className="handoff-issues" aria-label="Hints">
            <li data-level="warning">
              The film has fewer than three chapters; YouTube shows no chapter list then.
            </li>
          </ul>
        ) : null}
        {limits.length ? (
          <ul className="handoff-issues" aria-label="YouTube limits" data-publish-limits>
            {limits.map((m) => (
              <li key={m} data-level="error">
                {m}
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="form-error" data-publish-error>
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" data-publish-notice>
            {notice}
          </p>
        ) : null}
        <div className="guided-actions">
          {!readonly ? (
            <button
              type="button"
              className="button button-primary"
              disabled={!!busy || !!limits.length || (!!approved && !changed)}
              aria-busy={busy === 'approve'}
              onClick={() => void approve()}
              data-approve-package
            >
              {busy === 'approve'
                ? 'Approving…'
                : approved && !changed
                  ? `Approved (v${state.saved!.version})`
                  : 'Approve package'}
            </button>
          ) : null}
          {state.saved?.current && changed ? (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setTitle(state.saved!.title);
                setDescription(state.saved!.description);
                setTags(state.saved!.tags.join(', '));
                setThumb(null);
                setRedraw(false);
              }}
            >
              Undo changes
            </button>
          ) : null}
          {thumb || shownThumb ? (
            <a
              className="button button-secondary"
              href={shownThumb ?? '#'}
              download="thumbnail.jpg"
              data-publish-thumb-download
            >
              Download thumbnail
            </a>
          ) : null}
        </div>
      </div>
      <YoutubeUploadPanel
        projectId={projectId}
        packageVersion={approved ? state.saved!.version : null}
        ready={!!approved && !changed}
        readonly={readonly}
      />
    </>
  );
}
