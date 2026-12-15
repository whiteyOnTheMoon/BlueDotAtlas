'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 109 (DEC-159): the MediaCoverage report in step 4. Per scene of the approved script:
 * shots needed, matching media and their length, quality problems, repetitions and duplicate
 * files. A gap blocks the render checklist until a deliberate fallback is documented here.
 */
type Clip = {
  id: string;
  kind: string;
  title: string;
  seconds: number | null;
  rights: string;
  issues: string[];
  alsoIn: string[];
  sameFileAs: string[];
};
type Fallback = { kind: string; reason: string; revision: number; createdAt: string };
type Scene = {
  segmentId: string;
  section: string;
  kind: string | null;
  subject: string | null;
  durationSeconds: number;
  shotsNeeded: number;
  availableSeconds: number;
  clips: Clip[];
  gap: number;
  status: 'covered' | 'gap' | 'fallback' | 'generated' | 'no_intent';
  fallback: Fallback | null;
  outdatedFallback: boolean;
  warnings: string[];
};
type Coverage = {
  locked: boolean;
  available: boolean;
  notReady: string | null;
  report: {
    scriptVersion: number;
    scenes: Scene[];
    summary: {
      searchable: number;
      covered: number;
      gaps: number;
      fallbacks: number;
      warnings: number;
      repeated: number;
      duplicateFiles: number;
    };
  } | null;
};

const FALLBACKS: Record<string, string> = {
  variant: 'Use the scene variant from the script',
  generated_graphic: 'Renderer-built still or graphic',
  repeat_clip: 'Repeat a clip of this scene on purpose',
  longer_shots: 'Fewer, longer shots',
  withdrawn: 'Withdraw the fallback',
};
const ISSUES: Record<string, string> = {
  low_resolution: 'below 1280×720',
  portrait: 'portrait',
  too_short: 'shorter than one shot',
  rights_pending: 'project rights pending',
  rights_blocked: 'blocked for this project',
};
const STATUS: Record<Scene['status'], string> = {
  covered: 'Covered',
  gap: 'Gap',
  fallback: 'Fallback documented',
  generated: 'Built by the renderer',
  no_intent: 'No visual intent',
};
const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';

export function MediaCoverage({
  projectId,
  readonly,
  refreshToken,
  rightsToken,
}: {
  projectId: string;
  readonly: boolean;
  refreshToken: unknown;
  rightsToken: unknown;
}) {
  const url = `/api/v1/projects/${projectId}/media-coverage`;
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [drafts, setDrafts] = useState<Record<string, { kind: string; reason: string }>>({});

  const load = useCallback(async () => {
    const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (!res?.ok) {
      setFailed(problemText(body));
      return;
    }
    setFailed('');
    setCoverage(body as Coverage);
  }, [url]);

  useEffect(() => {
    void load();
  }, [load, refreshToken, rightsToken]);

  async function save(scene: Scene) {
    const draft = drafts[scene.segmentId] ?? { kind: '', reason: '' };
    setBusy(scene.segmentId);
    setNotice('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          segmentId: scene.segmentId,
          kind: draft.kind,
          reason: draft.reason,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) setNotice(problemText(body));
      else {
        setCoverage(body as Coverage);
        setDrafts((d) => ({ ...d, [scene.segmentId]: { kind: '', reason: '' } }));
        setNotice(
          draft.kind === 'withdrawn'
            ? `The fallback for ${scene.segmentId} was withdrawn.`
            : `The fallback for ${scene.segmentId} is documented.`,
        );
      }
    } finally {
      setBusy(null);
    }
  }

  const report = coverage?.report ?? null;
  const disabled = readonly || !!coverage?.locked || busy !== null;
  return (
    <section
      className="panel-card media-coverage"
      aria-labelledby="media-coverage-heading"
      data-coverage-gaps={report?.summary.gaps ?? ''}
    >
      <h3 id="media-coverage-heading">Media coverage</h3>
      {failed ? <p role="alert">{failed}</p> : null}
      {coverage && !coverage.available ? (
        <p className="muted" data-coverage-hint="script">
          The coverage report starts once the script is approved in step 5.
        </p>
      ) : null}
      {report ? (
        <p className="muted" data-coverage-summary="">
          Script v{report.scriptVersion}: {report.summary.covered} of {report.summary.searchable}{' '}
          scenes covered · {report.summary.gaps} with a gap · {report.summary.fallbacks} with a
          documented fallback · {report.summary.repeated} repeated{' '}
          {report.summary.repeated === 1 ? 'item' : 'items'} · {report.summary.duplicateFiles}{' '}
          duplicate {report.summary.duplicateFiles === 1 ? 'file' : 'files'}
        </p>
      ) : null}
      {report && report.summary.gaps > 0 ? (
        <p className="media-warning" role="status">
          {report.summary.gaps === 1 ? '1 scene lacks' : `${report.summary.gaps} scenes lack`}{' '}
          footage. Add media or document a fallback before rendering.
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="muted">
          {notice}
        </p>
      ) : null}
      {report ? (
        <ol className="coverage-list">
          {report.scenes.map((s) => {
            const draft = drafts[s.segmentId] ?? { kind: '', reason: '' };
            const formId = 'coverage-' + s.segmentId;
            return (
              <li key={s.segmentId} data-coverage-scene={s.segmentId} data-status={s.status}>
                <h4>
                  {s.section} · {s.kind ?? 'no visual intent'}
                  {s.subject ? ': ' + s.subject : ''}
                </h4>
                <p className={'media-badge coverage-' + s.status}>
                  {STATUS[s.status]}
                  {s.status === 'gap' || s.status === 'fallback'
                    ? `: ${s.gap} more ${s.gap === 1 ? 'shot' : 'shots'} needed`
                    : ''}
                </p>
                {s.status !== 'generated' && s.status !== 'no_intent' ? (
                  <p className="muted">
                    {s.durationSeconds.toFixed(1)} s · needs {s.shotsNeeded}{' '}
                    {s.shotsNeeded === 1 ? 'shot' : 'shots'} · {s.clips.length} matching{' '}
                    {s.clips.length === 1 ? 'item' : 'items'} filling{' '}
                    {s.availableSeconds.toFixed(1)} s
                  </p>
                ) : null}
                {s.warnings.length ? (
                  <ul className="coverage-warnings" aria-label={'Warnings for ' + s.segmentId}>
                    {s.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                ) : null}
                {s.clips.length ? (
                  <ul className="coverage-clips" aria-label={'Matching media for ' + s.segmentId}>
                    {s.clips.map((c) => (
                      <li key={c.id} data-clip={c.id}>
                        {c.title} ({c.kind === 'video' ? 'video' : 'image'}
                        {c.seconds !== null ? `, ${c.seconds.toFixed(1)} s` : ''})
                        {c.issues.length
                          ? ' · ' + c.issues.map((i) => ISSUES[i] ?? i).join(', ')
                          : ''}
                        {c.alsoIn.length ? ' · also matches ' + c.alsoIn.join(', ') : ''}
                        {c.sameFileAs.length ? ' · same file as another item' : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {s.fallback ? (
                  <p data-fallback={s.fallback.kind}>
                    Fallback (revision {s.fallback.revision}): {FALLBACKS[s.fallback.kind]} –{' '}
                    {s.fallback.reason}
                  </p>
                ) : null}
                {s.outdatedFallback ? (
                  <p className="media-warning">
                    The documented fallback was written for an earlier motif of this scene.
                  </p>
                ) : null}
                {s.status === 'gap' || s.status === 'fallback' ? (
                  <form
                    className="coverage-fallback"
                    aria-label={'Fallback for ' + s.segmentId}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void save(s);
                    }}
                  >
                    <label htmlFor={formId + '-kind'}>Fallback</label>
                    <select
                      id={formId + '-kind'}
                      value={draft.kind}
                      disabled={disabled}
                      onChange={(e) =>
                        setDrafts((d) => ({
                          ...d,
                          [s.segmentId]: { ...draft, kind: e.target.value },
                        }))
                      }
                    >
                      <option value="">Choose…</option>
                      {Object.entries(FALLBACKS)
                        .filter(([k]) => k !== 'withdrawn' || s.fallback)
                        .map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                    </select>
                    <label htmlFor={formId + '-reason'}>Why (10–500 characters)</label>
                    <textarea
                      id={formId + '-reason'}
                      value={draft.reason}
                      disabled={disabled}
                      maxLength={500}
                      rows={2}
                      onChange={(e) =>
                        setDrafts((d) => ({
                          ...d,
                          [s.segmentId]: { ...draft, reason: e.target.value },
                        }))
                      }
                    />
                    <button
                      className="button button-secondary"
                      type="submit"
                      disabled={disabled || !draft.kind || draft.reason.trim().length < 10}
                    >
                      {draft.kind === 'withdrawn' ? 'Withdraw fallback' : 'Document fallback'}
                    </button>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}
