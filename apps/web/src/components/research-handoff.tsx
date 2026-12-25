'use client';

import { useCallback, useEffect, useState } from 'react';
import { LANGUAGE_LABELS, type ProjectLanguage } from '@bluedotatlas/core/project-brief';
import {
  EXCLUSION_TEXT,
  type BindingState,
  type ResearchHandoffData,
} from '@bluedotatlas/core/research-handoff';

/**
 * Roadmap 133 (DEC-164): what the selected topic hands to the script. Only the facts of the
 * frozen brief (claims reviewed as confirmed or qualified) and its open questions reach the
 * outline and the script; every other claim of the snapshot is listed with its reason.
 */
type Binding = {
  state: BindingState;
  text: string;
  version: number | null;
  snapshotVersion: number | null;
};
type State = {
  selected: boolean;
  snapshot: { version: number; topicKey: string; contentHash: string; createdAt: string } | null;
  register: { hash: string; sources: number } | null;
  projectBrief: {
    revision: number;
    language: ProjectLanguage;
    targetMinutes: number | null;
    note: string | null;
  };
  handoff: ResearchHandoffData | null;
  handoffHash: string | null;
  binding: { outline: Binding; script: Binding };
};

export function ResearchHandoff({
  projectId,
  refreshToken,
}: {
  projectId: string;
  refreshToken: unknown;
}) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/projects/${projectId}/research-handoff`, {
      cache: 'no-store',
    }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) {
      setFailed(
        (body as { error?: { message?: string } } | null)?.error?.message ??
          'The research handoff could not be loaded.',
      );
      return;
    }
    setFailed('');
    setState(body as State);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  const h = state?.handoff ?? null;
  const brief = state?.projectBrief;
  return (
    <section
      className="panel-card research-handoff"
      aria-labelledby="handoff-title"
      data-handoff-selected={state ? String(state.selected) : undefined}
      data-handoff-facts={h ? h.facts.length : undefined}
      data-handoff-excluded={h ? h.excluded.length : undefined}
      data-handoff-ok={h ? String(h.ok) : undefined}
      data-handoff-snapshot={state?.snapshot?.version}
    >
      <h3 id="handoff-title">Handoff to the script</h3>
      <p className="muted">
        The outline and the script use only the facts below: claims of the selected topic that were
        reviewed as confirmed or qualified, as frozen in the snapshot. Open questions may be
        mentioned as open. Nothing else from the research reaches the script.
      </p>
      {failed ? (
        <p role="alert" className="form-error">
          {failed}{' '}
          <button className="button button-secondary" type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      ) : !state ? (
        <p className="muted loading" role="status">
          Loading the handoff…
        </p>
      ) : !state.selected || !h || !state.snapshot ? (
        <p className="muted" data-handoff-empty>
          No topic selected yet. Select a topic above; its brief, claims and source state are then
          frozen and handed to the script.
        </p>
      ) : (
        <>
          <dl className="handoff-summary">
            <div>
              <dt>Topic</dt>
              <dd>
                {h.label} · snapshot version {state.snapshot.version}
              </dd>
            </div>
            <div>
              <dt>Sources</dt>
              <dd>
                {state.register
                  ? `${state.register.sources} source${state.register.sources === 1 ? '' : 's'} frozen with the snapshot`
                  : 'Snapshot taken before the source register was recorded'}
                {' · '}
                {h.reports} report{h.reports === 1 ? '' : 's'}
              </dd>
            </div>
            {brief ? (
              <div>
                <dt>Project brief</dt>
                <dd data-handoff-language={brief.language}>
                  {LANGUAGE_LABELS[brief.language] ?? brief.language}
                  {brief.targetMinutes ? ` · about ${brief.targetMinutes} min` : ''}
                  {brief.revision ? ` · revision ${brief.revision}` : ' · defaults'}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Outline</dt>
              <dd data-binding="outline" data-binding-state={state.binding.outline.state}>
                {state.binding.outline.version
                  ? `Version ${state.binding.outline.version} (snapshot ${state.binding.outline.snapshotVersion}): `
                  : ''}
                {state.binding.outline.text}
              </dd>
            </div>
            <div>
              <dt>Script</dt>
              <dd data-binding="script" data-binding-state={state.binding.script.state}>
                {state.binding.script.version
                  ? `Version ${state.binding.script.version} (snapshot ${state.binding.script.snapshotVersion}): `
                  : ''}
                {state.binding.script.text}
              </dd>
            </div>
          </dl>
          {h.issues.length ? (
            <ul className="handoff-issues" aria-label="Handoff checks">
              {h.issues.map((i, n) => (
                <li key={n} data-issue={i.code} data-level={i.level}>
                  <strong>{i.level === 'error' ? 'Error' : 'Note'}:</strong> {i.text}
                </li>
              ))}
            </ul>
          ) : null}
          <h4>
            Handed to the script ({h.facts.length} fact{h.facts.length === 1 ? '' : 's'})
          </h4>
          <ul className="handoff-facts">
            {h.facts.map((f) => (
              <li key={f.claimId} data-fact={f.claimId} data-verdict={f.verdict}>
                <span className="handoff-verdict">{f.verdict}</span> {f.statement}
                {f.caveats.length ? (
                  <span className="muted"> — caveat: {f.caveats.join(' · ')}</span>
                ) : null}
              </li>
            ))}
          </ul>
          {h.openQuestions.length ? (
            <>
              <h4>Open questions ({h.openQuestions.length})</h4>
              <ul className="handoff-open">
                {h.openQuestions.map((q, n) => (
                  <li key={n} data-open={q.claimId ?? ''}>
                    {q.text}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h4>Not handed to the script ({h.excluded.length})</h4>
          {h.excluded.length ? (
            <ul className="handoff-excluded">
              {h.excluded.map((e) => (
                <li key={e.claimId} data-excluded={e.claimId} data-reason={e.reason}>
                  {e.statement} <span className="muted">— {EXCLUSION_TEXT[e.reason]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Every claim of the snapshot is used.</p>
          )}
        </>
      )}
    </section>
  );
}
