'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { wizardStepSlugs } from '@bluedotatlas/core/status';

/**
 * Roadmap 138 (DEC-169): what depends on what. In steps 3–6 the panel says what a change made
 * in this step would make out of date and warns when that means paid regeneration (LLM, TTS).
 * In step 7 it lists every artifact with its state; an out-of-date render is never shown as
 * the final version.
 */
type Artifact = {
  key: string;
  label: string;
  step: number;
  version: string | null;
  status: 'missing' | 'current' | 'stale';
  reasons: string[];
  cause: string | null;
};
type Change = {
  change: 'topic' | 'script' | 'voice' | 'media';
  affected: string[];
  paid: { key: string; label: string; kind: 'llm' | 'tts' }[];
  warning: string | null;
};
type Report = { artifacts: Artifact[]; stale: string[]; finalRender: boolean; changes: Change[] };

const STATE: Record<Artifact['status'], string> = {
  missing: 'Not made yet',
  current: 'Current',
  stale: 'Out of date',
};

const CHANGE_TEXT: Record<Change['change'], string> = {
  topic: 'Accepting topic updates',
  script: 'Changing the script',
  voice: 'Making a new narration take',
  media: 'Changing the media',
};

export function DependencyPanel({
  projectId,
  change,
  full = false,
}: {
  projectId: string;
  change?: Change['change'];
  full?: boolean;
}) {
  const [report, setReport] = useState<Report | null>(null);
  // HTTP status of the last failed load (0 = no answer), null when it loaded.
  const [failed, setFailed] = useState<number | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/projects/${projectId}/dependencies`, {
      cache: 'no-store',
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as Report | null;
    if (!res?.ok || !body?.artifacts) {
      setFailed(res?.status ?? 0);
      return;
    }
    setFailed(null);
    setReport(body);
  }, [projectId]);

  useEffect(() => {
    void load();
    const reload = () => void load();
    const events = ['bda:scene-plan-saved', 'bda:render-changed', 'bda:render-status', 'focus'];
    for (const e of events) window.addEventListener(e, reload);
    return () => {
      for (const e of events) window.removeEventListener(e, reload);
    };
  }, [load]);

  if (failed !== null)
    return (
      <p className="muted" role="status" data-dependencies-failed={failed}>
        The dependency check could not be loaded
        {failed ? ` (HTTP ${failed})` : ' (no answer from the server)'}.{' '}
        <button type="button" className="button button-secondary" onClick={() => void load()}>
          Try again
        </button>
      </p>
    );
  if (!report) return null;
  const label = (key: string) => report.artifacts.find((a) => a.key === key)?.label ?? key;
  const impact = change ? report.changes.find((c) => c.change === change) : undefined;
  const stale = report.artifacts.filter((a) => a.status === 'stale');
  if (!full && !stale.length && !impact?.affected.length) return null;

  return (
    <section
      className="panel-card dependency-panel"
      aria-labelledby={`dependency-title-${change ?? 'all'}`}
      data-dependency-panel={change ?? 'all'}
      data-final-render={String(report.finalRender)}
    >
      <h3 id={`dependency-title-${change ?? 'all'}`}>Dependencies</h3>
      {impact && impact.affected.length ? (
        <div className="dependency-impact" data-change-impact={impact.change}>
          <p>
            <strong>{CHANGE_TEXT[impact.change]}</strong> makes{' '}
            {impact.affected.map(label).join(', ')} out of date.
          </p>
          {impact.warning ? (
            <p className="dependency-paid" data-paid-warning>
              Paid regeneration:{' '}
              {impact.paid.map((p) => `${p.label} (${p.kind.toUpperCase()})`).join(', ')}. Costs are
              taken from the monthly budget; only changed parts are regenerated, and paid runs above
              the approval line still ask before they start.
            </p>
          ) : null}
        </div>
      ) : null}
      {stale.length && !full ? (
        <p className="muted" data-stale-summary>
          Out of date now: {stale.map((a) => a.label).join(', ')}.
        </p>
      ) : null}
      {full ? (
        <>
          <p className="muted">
            {report.finalRender
              ? 'The latest render is made from the current versions of everything it depends on.'
              : 'There is no final render: no render yet, or something it depends on changed.'}
          </p>
          <ul className="dependency-list">
            {report.artifacts.map((a) => (
              <li key={a.key} data-artifact={a.key} data-artifact-status={a.status}>
                <span>
                  <strong>{a.label}</strong>
                  {a.version ? <span className="muted"> · {a.version}</span> : null}
                </span>
                <span className={`dependency-state dependency-${a.status}`}>{STATE[a.status]}</span>
                {a.status === 'stale' ? (
                  <span className="dependency-reasons">
                    {a.reasons.join(' · ')}
                    {' · '}
                    <Link
                      href={`/admin/projects/${projectId}/studio/${wizardStepSlugs[a.step - 1]}`}
                    >
                      Go to step {a.step}
                    </Link>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
