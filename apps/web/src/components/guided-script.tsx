'use client';

import { useCallback, useEffect, useState } from 'react';
import { ScriptStudio } from './script-studio';

/**
 * Roadmap 159 (DEC-182): wizard step 4, the script in one pass with one approval.
 * "Write script" runs the whole chain in short requests: outline from the saved research
 * (deterministic, free), script by the AI from those facts only, short scenes expanded,
 * scenes with fact-check issues written once more, visual intents filled in. The editor reads
 * the result and approves it with one click (all scenes, then the script version). Real
 * problems stop the chain with their reason; the scene editor stays available for details.
 */

type Segment = { id: string; text: string; visualIntent?: unknown };
type Section = { id: string; title: string; status: string; segments: Segment[] };
type Script = { version: number; seconds: number; document: { sections: Section[] } };
type Finding = {
  id: string;
  sectionId: string | null;
  severity: 'issue' | 'warning';
  message: string;
  open: boolean;
};
type Approval = { approval: { approved: boolean; staleSince: number | null } };
type State = {
  script: Script | null;
  short: { sectionId: string }[];
  findings: Finding[];
  seconds: number | null;
  approved: boolean;
  outline: { snapshotVersion: number; ok: boolean; issues: string[] } | null;
};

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
const problemText = (body: Record<string, unknown> | null, fallback = 'The request failed.') =>
  (body?.error as { message?: string } | undefined)?.message ?? fallback;
const versionOf = (body: Record<string, unknown> | null) =>
  (body?.version as { version?: number } | undefined)?.version;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

type Progress = { key: string; text: string; state: 'running' | 'done' | 'failed' };

export function GuidedScript({
  projectId,
  snapshotVersion,
  readonly,
  onApproved,
  onNext,
}: {
  projectId: string;
  /** Latest saved research (topic snapshot); the outline is redrafted when it is newer. */
  snapshotVersion: number | null;
  readonly: boolean;
  onApproved: () => Promise<void>;
  onNext: () => void;
}) {
  const base = '/api/v1/projects/' + projectId;
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState('');
  const [steps, setSteps] = useState<Progress[]>([]);
  const [error, setError] = useState('');
  const [editorKey, setEditorKey] = useState(0);

  const load = useCallback(async () => {
    const [o, s] = await Promise.all([call(base + '/outline'), call(base + '/script')]);
    const latestOutline = o.body?.latest as
      | {
          snapshotVersion: number;
          checkOk: boolean;
          check: { ok: boolean; issues: { message: string }[] } | null;
        }
      | null
      | undefined;
    const script = s.status === 200 ? ((s.body?.latest as Script | null) ?? null) : null;
    let findings: Finding[] = [];
    let seconds: number | null = null;
    let approved = false;
    if (script) {
      const [f, d, a] = await Promise.all([
        call(base + '/script/fact-check'),
        call(base + '/script/duration'),
        call(base + '/script/approval'),
      ]);
      findings = f.status === 200 ? ((f.body?.findings as Finding[]) ?? []) : [];
      seconds = d.status === 200 ? ((d.body?.totalSeconds as number) ?? null) : null;
      approved = a.status === 200 && !!(a.body as Approval | null)?.approval.approved;
    }
    setState({
      script,
      short: s.status === 200 ? ((s.body?.short as { sectionId: string }[]) ?? []) : [],
      findings,
      seconds,
      approved,
      outline: latestOutline
        ? {
            snapshotVersion: latestOutline.snapshotVersion,
            ok: latestOutline.checkOk && !!latestOutline.check?.ok,
            issues: latestOutline.check?.issues.map((i) => i.message) ?? [],
          }
        : null,
    });
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function write() {
    setBusy('write');
    setError('');
    const log: Progress[] = [];
    const show = (p: Progress) => {
      const i = log.findIndex((x) => x.key === p.key);
      if (i >= 0) log[i] = p;
      else log.push(p);
      setSteps([...log]);
    };
    try {
      // 1. Outline from the saved research (free); redrafted when the research is newer.
      const o = await call(base + '/outline');
      const outline = o.body?.latest as
        | { version: number; snapshotVersion: number; checkOk: boolean; check: { ok: boolean } }
        | null
        | undefined;
      let ok = !!outline && outline.checkOk && !!outline.check?.ok;
      if (!outline || !ok || (snapshotVersion && outline.snapshotVersion !== snapshotVersion)) {
        show({
          key: 'outline',
          text: 'Planning the chapters from the research…',
          state: 'running',
        });
        const d = await call(base + '/outline/draft', 'POST', {
          parentVersion: outline?.version ?? null,
        });
        if (d.status !== 200 && d.status !== 201) {
          show({
            key: 'outline',
            text: 'The chapters could not be planned: ' + problemText(d.body),
            state: 'failed',
          });
          return;
        }
        const again = await call(base + '/outline');
        const latest = again.body?.latest as { checkOk: boolean; check: { ok: boolean } } | null;
        ok = !!latest && latest.checkOk && !!latest.check?.ok;
        if (!ok) {
          show({
            key: 'outline',
            text: 'The research does not carry a film yet (see the problems below). Research more in step 3.',
            state: 'failed',
          });
          return;
        }
      }
      show({ key: 'outline', text: 'Chapters planned', state: 'done' });

      // 2. The script, only from the reviewed facts.
      show({ key: 'draft', text: 'Writing the narration…', state: 'running' });
      const g = await call(base + '/script/generate', 'POST', {
        parentVersion: state?.script?.version ?? null,
      });
      if (g.status !== 201) {
        show({
          key: 'draft',
          text: 'The script could not be written: ' + problemText(g.body),
          state: 'failed',
        });
        return;
      }
      show({ key: 'draft', text: 'Narration written', state: 'done' });

      // 3. Scenes well below their word budget, written again fuller (DEC-179).
      let s = await call(base + '/script');
      let version = (s.body?.latest as Script | null)?.version ?? null;
      const short = (s.body?.short as { sectionId: string }[] | undefined) ?? [];
      for (const [i, x] of short.entries()) {
        if (!version) break;
        show({
          key: 'expand',
          text: `Expanding short scene ${i + 1} of ${short.length}…`,
          state: 'running',
        });
        const e = await call(base + '/script/sections/' + x.sectionId + '/regenerate', 'POST', {
          parentVersion: version,
          mode: 'expand',
        });
        if (e.status !== 201) break;
        version = versionOf(e.body) ?? version;
      }
      if (short.length)
        show({ key: 'expand', text: `${short.length} short scene(s) expanded`, state: 'done' });

      // 4. Scenes with fact-check issues are written once more from the same facts.
      const f = await call(base + '/script/fact-check');
      const issueSections = [
        ...new Set(
          ((f.body?.findings as Finding[] | undefined) ?? [])
            .filter((x) => x.open && x.severity === 'issue' && x.sectionId)
            .map((x) => x.sectionId as string),
        ),
      ];
      for (const [i, id] of issueSections.entries()) {
        if (!version) break;
        show({
          key: 'fix',
          text: `Rewriting scene ${i + 1} of ${issueSections.length} with a fact-check issue…`,
          state: 'running',
        });
        const r = await call(base + '/script/sections/' + id + '/regenerate', 'POST', {
          parentVersion: version,
          mode: 'regenerate',
        });
        if (r.status !== 201) break;
        version = versionOf(r.body) ?? version;
      }
      if (issueSections.length)
        show({
          key: 'fix',
          text: `${issueSections.length} scene(s) with a fact-check issue rewritten`,
          state: 'done',
        });

      // 5. Visual intents (116), free.
      s = await call(base + '/script');
      version = (s.body?.latest as Script | null)?.version ?? version;
      if (version) {
        const v = await call(base + '/script/visual-intents', 'POST', { parentVersion: version });
        if (v.status !== 200 && v.status !== 201) {
          show({ key: 'visuals', text: 'Visual ideas could not be added', state: 'failed' });
          setError(`Visual ideas: ${problemText(v.body)} Approving the script tries again.`);
        }
      }
      show({ key: 'ready', text: 'Script ready to read', state: 'done' });
    } catch {
      setError('Writing was interrupted. Start it again; saved versions are kept.');
    } finally {
      await load();
      setEditorKey((n) => n + 1);
      setBusy('');
    }
  }

  async function approve() {
    if (!state?.script) return;
    setBusy('approve');
    setError('');
    try {
      let version = state.script.version;
      let sections = state.script.document.sections;
      // Every scene needs a visual idea (116): the media search (step 5) and the scene plan
      // read them. A script without them gets them now, before the approval.
      if (sections.some((sec) => sec.segments.some((g) => !g.visualIntent))) {
        const v = await call(base + '/script/visual-intents', 'POST', { parentVersion: version });
        if (v.status !== 200 && v.status !== 201) {
          setError(`Visual ideas could not be added: ${problemText(v.body)}`);
          return;
        }
        version = versionOf(v.body) ?? version;
        sections =
          (v.body?.version as { document?: Script['document'] } | undefined)?.document?.sections ??
          sections;
      }
      for (const section of sections) {
        if (section.status === 'approved') continue;
        const r = await call(base + '/script/edit', 'POST', {
          parentVersion: version,
          op: { op: 'approve_section', sectionId: section.id },
        });
        if (r.status !== 200 && r.status !== 201) {
          setError(problemText(r.body, 'A scene could not be approved.'));
          return;
        }
        version = versionOf(r.body) ?? version;
      }
      const a = await call(base + '/script/approval', 'POST', {
        scriptVersion: version,
        decision: 'approved',
      });
      if (a.status !== 200 && a.status !== 201) {
        setError(problemText(a.body, 'The script could not be approved.'));
        return;
      }
      await onApproved();
    } finally {
      await load();
      setEditorKey((n) => n + 1);
      setBusy('');
    }
  }

  if (!state)
    return (
      <p role="status" className="loading">
        Loading the script…
      </p>
    );
  if (!snapshotVersion)
    return <p>Finish the research first (step 3); the script is written from it.</p>;

  const script = state.script;
  const sections = script?.document.sections ?? [];
  const openIssues = state.findings.filter((f) => f.open && f.severity === 'issue');
  const anyApproved = sections.some((s) => s.status === 'approved');
  const outdated =
    !!state.outline && !!snapshotVersion && state.outline.snapshotVersion !== snapshotVersion;
  const minutes = state.seconds ?? script?.seconds ?? 0;
  const noVisuals = sections.some((sec) => sec.segments.some((g) => !g.visualIntent));
  const approved = state.approved && !noVisuals;

  return (
    <>
      <p className="muted">
        One action: the chapters are planned from the research, the AI writes the narration only
        from the confirmed facts, fills scenes that came out too short and rewrites scenes with a
        fact-check issue. You read the result and approve it once. Costs a few cents (Gemini).
      </p>
      {!readonly && !anyApproved ? (
        <div className="guided-actions">
          <button
            type="button"
            className={script && !outdated ? 'button button-secondary' : 'button button-primary'}
            disabled={!!busy}
            aria-busy={busy === 'write'}
            onClick={() => void write()}
            data-write-script
          >
            {busy === 'write' ? 'Writing…' : script ? 'Write the script again' : 'Write script'}
          </button>
        </div>
      ) : null}
      {outdated && script ? (
        <p data-script-outdated>
          The research changed after this script was written. Write the script again to use it.
        </p>
      ) : null}
      {steps.length ? (
        <ol className="guided-progress" aria-label="Script progress" aria-live="polite">
          {steps.map((s) => (
            <li key={s.key} data-progress={s.state}>
              {s.text}
            </li>
          ))}
        </ol>
      ) : null}
      {state.outline && !state.outline.ok ? (
        <ul className="handoff-issues" aria-label="Problems with the material" data-outline-issues>
          {state.outline.issues.map((m, i) => (
            <li key={i} data-level="error">
              <strong>Problem:</strong> {m}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="form-error" data-guided-script-error>
          {error}
        </p>
      ) : null}
      {script && busy !== 'write' ? (
        <div
          className="guided-result"
          data-guided-script={script.version}
          data-script-seconds={Math.round(minutes)}
          data-script-approved={String(approved)}
          data-script-visuals={String(!noVisuals)}
          data-open-issues={openIssues.length}
        >
          <p>
            <strong>
              Version {script.version} · {sections.length} scenes · about {clock(minutes)} min
            </strong>
            {approved ? ' · approved' : ''}
          </p>
          {state.approved && noVisuals ? (
            <p className="form-error" data-script-no-visuals>
              Some scenes have no visual idea yet, so step 5 cannot search media for them. Approve
              the script once more: the visual ideas are added first.
            </p>
          ) : null}
          <div className="guided-script-text" tabIndex={0} role="region" aria-label="Script text">
            {sections.map((section, i) => (
              <section key={section.id} data-guided-scene={section.id}>
                <h3>
                  {i + 1}. {section.title}
                </h3>
                {section.segments.map((seg) => (
                  <p key={seg.id}>{seg.text}</p>
                ))}
              </section>
            ))}
          </div>
          {openIssues.length ? (
            <p className="form-error" data-approve-blocked>
              {openIssues.length} fact-check {openIssues.length === 1 ? 'issue is' : 'issues are'}{' '}
              still open. Fix the text or mark a false alarm in “Edit scenes in detail” below, then
              approve.
            </p>
          ) : null}
          <div className="guided-actions">
            {approved ? (
              <button
                type="button"
                className="button button-primary"
                onClick={onNext}
                data-script-next
              >
                Continue to media →
              </button>
            ) : !readonly ? (
              <button
                type="button"
                className="button button-primary"
                disabled={!!busy || openIssues.length > 0}
                onClick={() => void approve()}
                data-approve-script
              >
                {busy === 'approve' ? 'Approving…' : 'Approve script'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {script ? (
        <details className="guided-details" open={openIssues.length > 0 || undefined}>
          <summary>Edit scenes in detail</summary>
          <ScriptStudio
            key={editorKey}
            projectId={projectId}
            readonly={readonly}
            onChanged={() => void load()}
          />
        </details>
      ) : null}
    </>
  );
}
