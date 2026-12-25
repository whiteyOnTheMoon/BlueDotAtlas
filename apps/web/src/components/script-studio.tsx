'use client';

import { useCallback, useEffect, useState } from 'react';
import { UiState } from './ui-state';

/**
 * Roadmap 119: studio step 5 – Script Studio. Scenes (sections) with narration, visual intent,
 * timing, sources and fact-check findings; edit one segment, approve or reopen a scene,
 * regenerate a single scene and look at earlier versions. Every action names the version it
 * was based on; the server refuses to change or drop any other approved scene.
 */
type Segment = {
  id: string;
  text: string;
  sourceRefs: { claimId: string; kind: string }[];
  expectedDurationSeconds: number;
  visualIntent: { kind: string; subject: string } | null;
};
type Section = {
  id: string;
  key: string;
  title: string;
  thesis: string;
  status: 'draft' | 'approved' | 'needs_review';
  segments: Segment[];
};
type Version = {
  version: number;
  origin: string;
  note: string;
  createdAt: string;
  seconds: number;
  document: { sections: Section[] };
};
type Summary = Omit<Version, 'document'>;
type Finding = {
  id: string;
  segmentId: string | null;
  sectionId: string | null;
  severity: 'issue' | 'warning';
  code: string;
  message: string;
  open: boolean;
};
type Approval = {
  latest: { version: number };
  approval: {
    approved: boolean;
    staleSince: number | null;
    record: { scriptVersion: number; decision: string; approver: string; createdAt: string } | null;
  };
  blockers: string[] | null;
  dependencies: {
    kind: string;
    refId: string;
    scriptVersion: number;
    sectionIds: string[];
    status: 'current' | 'recheck';
    reasons: string[];
  }[];
};
type Duration = { totalSeconds: number; format: string; warnings: string[] };

const statusLabel: Record<Section['status'], string> = {
  draft: 'Draft',
  approved: 'Approved',
  needs_review: 'Needs review',
};

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
  const body = (await response.json().catch(() => null)) as unknown;
  return { status: response.status, body };
}
const post = (path: string, body: unknown) =>
  api(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';

export function ScriptStudio({
  projectId,
  readonly,
  onChanged,
}: {
  projectId: string;
  readonly: boolean;
  /** 159: called after a change in the editor (edit, review, approval), e.g. by the wizard. */
  onChanged?: () => void;
}) {
  const base = '/api/v1/projects/' + projectId + '/script';
  const [latest, setLatest] = useState<Version | null>(null);
  const [versions, setVersions] = useState<Summary[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [duration, setDuration] = useState<Duration | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // A false alarm needs a short reason (the server requires at least 5 characters).
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [viewing, setViewing] = useState<Version | null>(null);
  const [approval, setApproval] = useState<Approval | null>(null);
  // 139 (DEC-179): scenes well below their word budget.
  const [short, setShort] = useState<{ sectionId: string; words: number; target: number }[]>([]);

  const load = useCallback(async () => {
    setFailed(null);
    const script = await api(base);
    if (script.status !== 200) {
      setLoaded(true);
      return setFailed(script.status);
    }
    const body = script.body as {
      latest: Version | null;
      versions: Summary[];
      short?: { sectionId: string; words: number; target: number }[];
    };
    setLatest(body.latest);
    setVersions(body.versions);
    setShort(body.short ?? []);
    setDrafts({});
    if (body.latest) {
      const [check, time, appr] = await Promise.all([
        api(base + '/fact-check'),
        api(base + '/duration'),
        api(base + '/approval'),
      ]);
      setApproval(appr.status === 200 ? (appr.body as Approval) : null);
      setFindings(check.status === 200 ? (check.body as { findings: Finding[] }).findings : []);
      setDuration(time.status === 200 ? (time.body as Duration) : null);
    }
    setLoaded(true);
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  // Runs one step per scene (each a short request), passing on the version it produced.
  async function eachScene(
    sectionIds: string[],
    step: (sectionId: string, parentVersion: number) => Promise<{ status: number; body: unknown }>,
    progress: (n: number, of: number) => string,
    done: (n: number) => string,
  ) {
    if (!latest || !sectionIds.length) return;
    setBusy(true);
    let version = latest.version;
    let n = 0;
    for (const id of sectionIds) {
      setNotice(progress(n + 1, sectionIds.length));
      const res = await step(id, version);
      if (res.status !== 200 && res.status !== 201) {
        setNotice(problemText(res.body));
        break;
      }
      version = (res.body as { version?: { version?: number } }).version?.version ?? version;
      n++;
    }
    setBusy(false);
    if (n === sectionIds.length) setNotice(done(n));
    await load();
    onChanged?.();
  }

  /** 139 (DEC-179): rewrites the too-short scenes fuller from the same facts, one by one. */
  function lengthenShortScenes(sectionIds: string[]) {
    return eachScene(
      sectionIds,
      (id, parentVersion) =>
        post(base + '/sections/' + id + '/regenerate', { parentVersion, mode: 'expand' }),
      (n, of) => `Expanding scene ${n} of ${of}…`,
      (n) => `${n} ${n === 1 ? 'scene' : 'scenes'} expanded; please review.`,
    );
  }

  /** 139 (DEC-179): approves every scene without open fact-check issues in one go. */
  function approveCleanScenes(sectionIds: string[]) {
    return eachScene(
      sectionIds,
      (id, parentVersion) =>
        post(base + '/edit', { parentVersion, op: { op: 'approve_section', sectionId: id } }),
      (n, of) => `Approving scene ${n} of ${of}…`,
      (n) => `${n} ${n === 1 ? 'scene' : 'scenes'} approved.`,
    );
  }

  async function act(label: string, path: string, body: unknown) {
    if (!latest) return;
    setBusy(true);
    setNotice('');
    const res = await post(
      path,
      path.endsWith('/approval') || path.endsWith('/fact-check/reviews')
        ? { scriptVersion: latest.version, ...(body as object) }
        : { parentVersion: latest.version, ...(body as object) },
    );
    setBusy(false);
    if (res.status === 200 || res.status === 201) {
      setNotice(label);
      await load();
      onChanged?.();
    } else {
      setNotice(problemText(res.body));
      if (res.status === 409) await load();
    }
  }

  async function view(version: number) {
    if (!version) return setViewing(null);
    const res = await api(base + '/versions/' + version);
    setViewing(res.status === 200 ? (res.body as Version) : null);
  }

  if (!loaded) return <p className="muted loading">Loading the script…</p>;
  if (failed)
    return (
      <UiState
        kind={failed === 401 ? 'session_expired' : 'service_unavailable'}
        actions={{ retry: { onClick: () => void load() } }}
        detail={'HTTP ' + failed}
      />
    );
  // A plain note, not an error state: an empty script is the normal start of step 5.
  if (!latest)
    return (
      <section className="panel-card script-studio" aria-labelledby="script-studio-title">
        <h3 id="script-studio-title">Script</h3>
        <p className="muted" data-script-empty>
          No script yet. Draft the outline and let the AI write the script above; the script then
          appears here scene by scene.
        </p>
      </section>
    );

  const sections = latest.document.sections;
  const openIssues = findings.filter((f) => f.open && f.severity === 'issue');
  const shortOpen = short.filter(
    (x) => sections.find((sec) => sec.id === x.sectionId)?.status !== 'approved',
  );
  const cleanToApprove = sections
    .filter((sec) => sec.status !== 'approved' && !openIssues.some((f) => f.sectionId === sec.id))
    .map((sec) => sec.id);
  // Findings about the whole script (e.g. one figure given differently in two places) belong to
  // no single segment; they are listed above the scenes so they can be resolved too.
  const scriptWide = findings.filter((f) => f.open && f.segmentId === null);
  const findingItem = (f: (typeof findings)[number]) => {
    const reason = (reasons[f.id] ?? '').trim();
    const isIssue = f.severity === 'issue';
    return (
      <li key={f.id} data-finding={f.code} data-severity={f.severity}>
        <strong>{isIssue ? 'Issue' : 'Warning'}:</strong> {f.message}
        {!readonly ? (
          <span className="script-finding-review">
            {isIssue ? (
              <input
                type="text"
                aria-label={'Why is this a false alarm? (' + f.code + ')'}
                placeholder="Why is this a false alarm?"
                maxLength={500}
                value={reasons[f.id] ?? ''}
                data-review-reason={f.id}
                onChange={(e) => setReasons({ ...reasons, [f.id]: e.target.value })}
              />
            ) : null}
            <button
              type="button"
              className="button button-secondary"
              disabled={busy || (isIssue && reason.length < 5)}
              data-review-finding={f.id}
              onClick={() =>
                void act(
                  isIssue ? 'Marked as a false alarm.' : 'Warning accepted.',
                  base + '/fact-check/reviews',
                  isIssue
                    ? { findingId: f.id, decision: 'false_positive', note: reason }
                    : { findingId: f.id, decision: 'accepted' },
                )
              }
            >
              {isIssue ? 'False alarm' : 'Accept'}
            </button>
          </span>
        ) : null}
      </li>
    );
  };

  return (
    <section className="panel-card script-studio" aria-labelledby="script-studio-title">
      <div className="source-register-head">
        <div>
          <h3 id="script-studio-title">Script</h3>
          <p className="muted" data-script-version={latest.version}>
            Version {latest.version} · {sections.length} scenes ·{' '}
            {duration ? `about ${clock(duration.totalSeconds)} min` : clock(latest.seconds)} ·{' '}
            {sections.filter((s) => s.status === 'approved').length} approved · {openIssues.length}{' '}
            open fact-check {openIssues.length === 1 ? 'issue' : 'issues'}
          </p>
          {duration?.warnings.map((w) => (
            <p key={w} className="muted">
              {w}
            </p>
          ))}
        </div>
      </div>
      {!readonly && (shortOpen.length || cleanToApprove.length) ? (
        <div className="script-actions" data-script-bulk>
          {shortOpen.length ? (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              data-lengthen-short={shortOpen.length}
              onClick={() => {
                if (
                  !window.confirm(
                    `Expand ${shortOpen.length} short ${shortOpen.length === 1 ? 'scene' : 'scenes'} with the language model? The same facts are explained more fully; this is a paid call per scene within the monthly budget.`,
                  )
                )
                  return;
                void lengthenShortScenes(shortOpen.map((x) => x.sectionId));
              }}
            >
              Lengthen {shortOpen.length} short {shortOpen.length === 1 ? 'scene' : 'scenes'}
            </button>
          ) : null}
          {cleanToApprove.length ? (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              data-approve-clean={cleanToApprove.length}
              onClick={() => void approveCleanScenes(cleanToApprove)}
            >
              Approve all clean scenes ({cleanToApprove.length})
            </button>
          ) : null}
        </div>
      ) : null}
      <p className="muted" role="status" aria-live="polite" data-script-notice>
        {notice}
      </p>

      {scriptWide.length ? (
        <div className="script-wide-findings" data-script-wide-findings>
          <h4>Findings for the whole script</h4>
          <p className="muted">
            These concern several scenes at once. Reopen and fix the scenes concerned, or give a
            short reason and mark the finding as a false alarm.
          </p>
          <ul className="script-findings">{scriptWide.map(findingItem)}</ul>
        </div>
      ) : null}

      <ol className="script-scenes">
        {sections.map((section, index) => {
          const sectionIssues = openIssues.filter((f) => f.sectionId === section.id);
          const approved = section.status === 'approved';
          const headingId = 'scene-' + section.id;
          return (
            <li
              key={section.id}
              className="script-scene"
              data-section={section.id}
              data-status={section.status}
              aria-labelledby={headingId}
            >
              <div className="script-scene-head">
                <h4 id={headingId}>
                  Scene {index + 1} · {section.title}
                </h4>
                <span className={'script-status script-status-' + section.status}>
                  {statusLabel[section.status]}
                </span>
                <span className="muted">
                  {section.segments
                    .reduce((sum, g) => sum + g.expectedDurationSeconds, 0)
                    .toFixed(1)}{' '}
                  s
                </span>
                {short.find((x) => x.sectionId === section.id) ? (
                  <span className="muted" data-scene-short={section.id}>
                    short: {short.find((x) => x.sectionId === section.id)!.words} of ~
                    {short.find((x) => x.sectionId === section.id)!.target} words
                  </span>
                ) : null}
              </div>
              {section.thesis ? <p className="muted">{section.thesis}</p> : null}
              {section.segments.map((segment) => {
                const value = drafts[segment.id] ?? segment.text;
                const changed = value.trim() !== segment.text;
                const notes = findings.filter((f) => f.segmentId === segment.id && f.open);
                return (
                  <div key={segment.id} className="script-segment" data-segment={segment.id}>
                    <label htmlFor={'seg-' + segment.id}>Narration {segment.id}</label>
                    <textarea
                      id={'seg-' + segment.id}
                      value={value}
                      rows={3}
                      maxLength={600}
                      readOnly={readonly}
                      onChange={(e) => setDrafts({ ...drafts, [segment.id]: e.target.value })}
                    />
                    <p className="muted script-meta">
                      {segment.expectedDurationSeconds.toFixed(1)} s · Visual:{' '}
                      {segment.visualIntent
                        ? `${segment.visualIntent.kind} – ${segment.visualIntent.subject}`
                        : 'not set'}{' '}
                      · Sources:{' '}
                      {segment.sourceRefs.length
                        ? segment.sourceRefs.map((r) => r.claimId).join(', ')
                        : 'none'}
                    </p>
                    {notes.length ? (
                      <ul className="script-findings">{notes.map(findingItem)}</ul>
                    ) : null}
                    {changed && !readonly ? (
                      <div className="script-actions">
                        <button
                          type="button"
                          className="button button-primary"
                          disabled={busy || !value.trim()}
                          onClick={() =>
                            void act('Saved ' + segment.id + '.', base + '/edit', {
                              op: { op: 'edit_segment', segmentId: segment.id, text: value },
                            })
                          }
                        >
                          Save text
                        </button>
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => {
                            const next = { ...drafts };
                            delete next[segment.id];
                            setDrafts(next);
                          }}
                        >
                          Discard
                        </button>
                        {approved ? (
                          <span className="muted">Saving reopens this scene for review.</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {readonly ? null : (
                <div className="script-actions">
                  {approved ? (
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() =>
                        void act(`Scene ${index + 1} reopened.`, base + '/edit', {
                          op: { op: 'reopen_section', sectionId: section.id },
                        })
                      }
                    >
                      Reopen scene {index + 1}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={busy || sectionIssues.length > 0}
                        aria-describedby={sectionIssues.length ? headingId + '-why' : undefined}
                        onClick={() =>
                          void act(`Scene ${index + 1} approved.`, base + '/edit', {
                            op: { op: 'approve_section', sectionId: section.id },
                          })
                        }
                      >
                        Approve scene {index + 1}
                      </button>
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Regenerate scene ${index + 1} with the language model? This is a paid call within the monthly budget; all other scenes stay as they are.`,
                            )
                          )
                            return;
                          void act(
                            `Scene ${index + 1} regenerated; please review it.`,
                            base + '/sections/' + section.id + '/regenerate',
                            {},
                          );
                        }}
                      >
                        Regenerate scene {index + 1}
                      </button>
                      {sectionIssues.length ? (
                        <span id={headingId + '-why'} className="muted">
                          Resolve {sectionIssues.length} open fact-check{' '}
                          {sectionIssues.length === 1 ? 'issue' : 'issues'} before approving.
                        </span>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {approval ? (
        <section
          className="script-approval"
          aria-labelledby="script-approval-title"
          data-script-approved={approval.approval.approved ? 'true' : 'false'}
        >
          <h4 id="script-approval-title">Script approval</h4>
          <p>
            {approval.approval.approved && approval.approval.record
              ? `Version ${approval.approval.record.scriptVersion} is approved (${new Date(
                  approval.approval.record.createdAt,
                ).toLocaleString('en-GB', {
                  timeZone: 'UTC',
                })} UTC). Voice, media and render may use it.`
              : approval.approval.staleSince
                ? `The approval of version ${approval.approval.staleSince} no longer applies: the script changed. Approve version ${latest.version} again.`
                : `Version ${latest.version} is not approved. Voice, media and render wait for this approval.`}
          </p>
          {approval.blockers?.length && !approval.approval.approved ? (
            <ul id="script-approval-blockers">
              {approval.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
          {readonly ? null : (
            <div className="script-actions">
              {approval.approval.approved ? (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => {
                    const note = window.prompt(
                      'Why is the approval revoked? (at least 5 characters)',
                    );
                    if (!note) return;
                    void act('Approval revoked.', base + '/approval', {
                      decision: 'revoked',
                      note,
                    });
                  }}
                >
                  Revoke approval
                </button>
              ) : (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={busy || !!approval.blockers?.length}
                  aria-describedby={
                    approval.blockers?.length ? 'script-approval-blockers' : undefined
                  }
                  onClick={() =>
                    void act(`Script version ${latest.version} approved.`, base + '/approval', {
                      decision: 'approved',
                    })
                  }
                >
                  Approve script version {latest.version}
                </button>
              )}
            </div>
          )}
          {approval.dependencies.length ? (
            <>
              <h5>Work based on the script</h5>
              <ul className="script-dependencies">
                {approval.dependencies.map((d) => (
                  <li
                    key={d.kind + d.refId + d.scriptVersion}
                    data-dependency={d.refId}
                    data-status={d.status}
                  >
                    <strong>
                      {d.kind} {d.refId}
                    </strong>{' '}
                    (from version {d.scriptVersion}
                    {d.sectionIds.length ? ', ' + d.sectionIds.join(', ') : ''}):{' '}
                    {d.status === 'current' ? 'Current' : 'Recheck'}
                    {d.reasons.length ? ' – ' + d.reasons.join('; ') : ''}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}

      <div className="script-history">
        <label htmlFor="script-version-view">Earlier versions</label>
        <select
          id="script-version-view"
          value={viewing?.version ?? ''}
          onChange={(e) => void view(Number(e.target.value))}
        >
          <option value="">Choose a version to view</option>
          {versions.map((v) => (
            <option key={v.version} value={v.version}>
              Version {v.version} · {v.origin}
              {v.note ? ' · ' + v.note : ''}
            </option>
          ))}
        </select>
        {viewing ? (
          <div className="script-version-view" data-viewing={viewing.version}>
            <p className="muted">
              Version {viewing.version} (read only) ·{' '}
              {new Date(viewing.createdAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC
            </p>
            {viewing.document.sections.map((s) => (
              <div key={s.id}>
                <h5>
                  {s.title} · {statusLabel[s.status]}
                </h5>
                {s.segments.map((g) => (
                  <p key={g.id}>{g.text}</p>
                ))}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
