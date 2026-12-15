'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 110 (DEC-160): media selection per scene in step 4. Ranked options (motif, quality,
 * rights) with assign, reject and favourite per scene, a confirmation per scene and the
 * automatic preselection, which never changes a confirmed or hand-made scene.
 */
type Option = {
  assetId: string;
  kind: string;
  title: string;
  score: number;
  reasons: string[];
  matches: boolean;
  usable: boolean;
};
type Scene = {
  segmentId: string;
  section: string;
  kind: string | null;
  subject: string | null;
  shotsNeeded: number;
  assigned: string[];
  rejected: string[];
  favorites: string[];
  confirmed: boolean;
  source: 'auto' | 'manual';
  missing: string[];
  options: Option[];
};
type Selection = {
  locked: boolean;
  available: boolean;
  notReady: string | null;
  run: { version: number; origin: string; changed: string[] } | null;
  stale: boolean;
  scenes: Scene[];
};

const REASONS: Record<string, string> = {
  motif_match: 'matches the motif',
  motif_partial: 'partly matches the motif',
  no_motif_match: 'does not match the motif',
  full_hd: 'Full HD',
  hd: 'HD',
  low_resolution: 'low resolution',
  landscape: 'landscape',
  portrait: 'portrait',
  long_enough: 'long enough for a shot',
  too_short: 'shorter than one shot',
  rights_approved: 'project rights approved',
  rights_pending: 'project rights pending',
  rights_blocked: 'blocked for this project',
  favorite: 'favourite',
};
const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';
const toggle = (list: string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

export function MediaSelection({
  projectId,
  readonly,
  refreshToken,
}: {
  projectId: string;
  readonly: boolean;
  refreshToken: unknown;
}) {
  const url = `/api/v1/projects/${projectId}/media-selection`;
  const [selection, setSelection] = useState<Selection | null>(null);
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
    setSelection(body as Selection);
  }, [url]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  async function preselect() {
    setBusy('auto');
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
        const next = body as Selection & { created: boolean };
        setSelection(next);
        setNotice(
          next.created
            ? `Preselection saved as version ${next.run?.version}; confirmed and hand-made scenes were kept.`
            : 'The preselection had nothing to change.',
        );
      }
    } finally {
      setBusy(null);
    }
  }

  async function save(scene: Scene, change: Partial<Scene>, message: string) {
    setBusy(scene.segmentId);
    setNotice('');
    try {
      const next = { ...scene, ...change };
      const res = await fetch(url + '/scene', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          segmentId: scene.segmentId,
          assigned: next.assigned,
          rejected: next.rejected,
          favorites: next.favorites,
          confirmed: next.confirmed,
          expectedVersion: selection?.run?.version ?? 0,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice(problemText(body));
        if (res.status === 409) await load();
      } else {
        setSelection(body as Selection);
        setNotice(message);
      }
    } finally {
      setBusy(null);
    }
  }

  const disabled = readonly || !!selection?.locked || busy !== null;
  const r = selection?.run ?? null;
  return (
    <section
      className="panel-card media-selection"
      aria-labelledby="media-selection-heading"
      data-selection-version={r?.version ?? 0}
    >
      <h3 id="media-selection-heading">Media selection per scene</h3>
      {failed ? <p role="alert">{failed}</p> : null}
      {selection && !selection.available ? (
        <p className="muted" data-selection-hint="script">
          The selection per scene starts once the script is approved in step 5.
        </p>
      ) : null}
      {selection?.available ? (
        <>
          <p className="muted" data-selection-summary="">
            {r
              ? `Selection version ${r.version} (${r.origin === 'auto' ? 'preselection' : 'edited'})`
              : 'No selection yet'}
            {' · '}
            {selection.scenes.filter((s) => s.confirmed).length} of {selection.scenes.length} scenes
            confirmed
          </p>
          {selection.stale ? (
            <p className="media-warning" role="status">
              The approved script changed since this selection. Run the preselection or edit the
              scenes to save it for the new script version.
            </p>
          ) : null}
          <button
            className="button button-secondary"
            type="button"
            disabled={disabled}
            onClick={() => void preselect()}
          >
            Preselect media
          </button>
        </>
      ) : null}
      {notice ? (
        <p role="status" className="muted">
          {notice}
        </p>
      ) : null}
      {selection?.available ? (
        <ol className="selection-list">
          {selection.scenes.map((s) => (
            <li
              key={s.segmentId}
              data-selection-scene={s.segmentId}
              data-confirmed={s.confirmed}
              data-source={s.source}
            >
              <h4>
                {s.section} · {s.kind}: {s.subject}
              </h4>
              <p className="muted">
                Needs {s.shotsNeeded} {s.shotsNeeded === 1 ? 'shot' : 'shots'} · {s.assigned.length}{' '}
                assigned ({s.source === 'auto' ? 'preselection' : 'chosen by hand'})
                {s.confirmed ? ' · confirmed' : ''}
              </p>
              {s.missing.length ? (
                <p className="media-warning">
                  {s.missing.length} assigned {s.missing.length === 1 ? 'item is' : 'items are'} no
                  longer approved for this project.
                </p>
              ) : null}
              <label className="selection-confirm">
                <input
                  type="checkbox"
                  checked={s.confirmed}
                  disabled={disabled}
                  onChange={(e) =>
                    void save(
                      s,
                      { confirmed: e.target.checked },
                      e.target.checked
                        ? `The selection of ${s.segmentId} is confirmed; the preselection will not change it.`
                        : `The selection of ${s.segmentId} is no longer confirmed.`,
                    )
                  }
                />{' '}
                Selection confirmed
              </label>
              <ul className="selection-options" aria-label={'Options for ' + s.segmentId}>
                {s.options.map((o) => {
                  const assigned = s.assigned.includes(o.assetId);
                  const rejected = s.rejected.includes(o.assetId);
                  const favorite = s.favorites.includes(o.assetId);
                  return (
                    <li
                      key={o.assetId}
                      data-option={o.assetId}
                      data-assigned={assigned}
                      data-rejected={rejected}
                      data-favorite={favorite}
                    >
                      <strong>{o.title}</strong>{' '}
                      <span className="muted">
                        ({o.kind === 'video' ? 'video' : 'image'}) · Fit {o.score}/100:{' '}
                        {o.reasons.map((x) => REASONS[x] ?? x).join(', ')}
                      </span>
                      <span className="selection-actions">
                        <button
                          className="button button-secondary"
                          type="button"
                          disabled={disabled || (!assigned && (!o.usable || rejected))}
                          aria-pressed={assigned}
                          aria-label={(assigned ? 'Unassign: ' : 'Assign: ') + o.title}
                          onClick={() =>
                            void save(
                              s,
                              { assigned: toggle(s.assigned, o.assetId) },
                              `${s.segmentId} saved.`,
                            )
                          }
                        >
                          {assigned ? 'Assigned' : 'Assign'}
                        </button>
                        <button
                          className="button button-secondary"
                          type="button"
                          disabled={disabled}
                          aria-pressed={rejected}
                          aria-label={(rejected ? 'Undo reject: ' : 'Reject: ') + o.title}
                          onClick={() =>
                            void save(
                              s,
                              {
                                rejected: toggle(s.rejected, o.assetId),
                                assigned: s.assigned.filter((x) => x !== o.assetId),
                              },
                              `${s.segmentId} saved.`,
                            )
                          }
                        >
                          {rejected ? 'Rejected' : 'Reject'}
                        </button>
                        <button
                          className="button button-secondary"
                          type="button"
                          disabled={disabled}
                          aria-pressed={favorite}
                          aria-label={(favorite ? 'Remove favourite: ' : 'Favourite: ') + o.title}
                          onClick={() =>
                            void save(
                              s,
                              { favorites: toggle(s.favorites, o.assetId) },
                              `${s.segmentId} saved.`,
                            )
                          }
                        >
                          {favorite ? '★ Favourite' : '☆ Favourite'}
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {!s.options.length ? (
                <p className="muted">No project media of a suitable type yet.</p>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
