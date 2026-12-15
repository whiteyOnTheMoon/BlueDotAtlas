'use client';

import { useCallback, useEffect, useState } from 'react';
import { CHANGE_TEXT, type RegisterChange } from '@bluedotatlas/core/source-register';

/**
 * Roadmap 132 (DEC-163): step 2 for this video. The shared register (076) needs no set-up per
 * video; when the topic is selected, the active register is frozen with the topic snapshot.
 * Later register changes are listed here and apply only to the next snapshot.
 */
type RegisterSource = { sourceId: string; revision: number; name: string; kind: string };
type State = {
  register: { hash: string; sources: RegisterSource[] };
  snapshotVersion: number | null;
  frozen: {
    snapshotVersion: number;
    hash: string;
    sources: RegisterSource[];
    createdAt: string;
  } | null;
  unrecorded: boolean;
  changes: RegisterChange[];
};

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export function ProjectSources({
  projectId,
  refreshToken,
}: {
  projectId: string;
  refreshToken: unknown;
}) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/projects/${projectId}/sources`, { cache: 'no-store' }).catch(
      () => null,
    );
    const body = await res?.json().catch(() => null);
    if (!res?.ok) {
      setFailed(
        (body as { error?: { message?: string } } | null)?.error?.message ??
          'The sources of this video could not be loaded.',
      );
      return;
    }
    setFailed('');
    setState(body as State);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const n = state?.register.sources.length ?? 0;
  return (
    <section
      className="panel-card project-sources"
      aria-labelledby="project-sources-heading"
      data-register-sources={n}
      data-frozen-version={state?.frozen?.snapshotVersion ?? ''}
      data-register-changes={state?.changes.length ?? 0}
    >
      <h3 id="project-sources-heading">Sources for this video</h3>
      {failed ? <p role="alert">{failed}</p> : null}
      {state ? (
        <>
          <p>
            {n
              ? `${n} active source${n === 1 ? '' : 's'} in the shared register – nothing to set up for this video.`
              : 'No source is active in the shared register yet. Activate one below; it then serves every video.'}
          </p>
          {state.frozen ? (
            <>
              <p data-frozen="true">
                Fixed with topic snapshot v{state.frozen.snapshotVersion} on{' '}
                {when(state.frozen.createdAt)}:{' '}
                {state.frozen.sources.map((s) => s.name).join(', ') || 'no active source'}.
              </p>
              {state.changes.length ? (
                <div className="register-changes" role="status">
                  <p>
                    The shared register changed since snapshot v{state.frozen.snapshotVersion}. This
                    snapshot keeps its sources; the changes apply to the next snapshot (“Accept
                    updates” in step 3).
                  </p>
                  <ul>
                    {state.changes.map((c) => (
                      <li key={c.kind + c.sourceId} data-change={c.kind}>
                        {c.name}: {CHANGE_TEXT[c.kind]} v{state.frozen!.snapshotVersion}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="muted">The shared register is unchanged since this snapshot.</p>
              )}
            </>
          ) : state.unrecorded ? (
            <p className="muted">
              Topic snapshot v{state.snapshotVersion} was frozen before sources were recorded with
              snapshots; the next snapshot records them.
            </p>
          ) : (
            <p className="muted">
              The active sources are fixed together with the topic snapshot when you select a topic
              in step 3.
            </p>
          )}
        </>
      ) : null}
    </section>
  );
}
