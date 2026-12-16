'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { stepNumberFromSlug, wizardStepSlugs, wizardSteps } from '@bluedotatlas/core/status';
import { uiStateKindForStatus } from '@bluedotatlas/core/ui-states';
import {
  renderBlockers,
  stepGateSummary,
  stepMissing,
  submitBlockers,
  type GateReason,
} from '@bluedotatlas/core/gating';
import {
  canLeaveWithoutLoss,
  saveState,
  saveStateLabels,
  type SaveState,
  type StepVersion,
} from '@bluedotatlas/core/autosave';
import { BrandMark } from './brand-mark';
import { DiscoverTopics } from './discover-topics';
import { MediaGallery } from './media-gallery';
import { ProjectBasics } from './project-basics';
import { ProjectSources } from './project-sources';
import { ResearchHandoff } from './research-handoff';
import { DependencyPanel } from './dependency-panel';
import { MediaWorkflowPanel } from './media-workflow';
import { ProductionLogPanel } from './production-log';
import { RenderControlPanel } from './render-control';
import { RenderPreflightPanel } from './render-preflight';
import { ScenePlanPanel } from './scene-plan';
import { ScriptDraftPanel } from './script-draft';
import { ScriptStudio } from './script-studio';
import { VoiceStudio } from './voice-studio';
import { RenderNarration } from './voice-approval';
import { SourceRegister } from './source-register';
import { UiState } from './ui-state';

type Step = {
  number: number;
  label: string;
  status: string;
  notes: string;
  editRevision: number;
  reviewState: 'draft' | 'submitted';
  updatedAt: string;
  versions: StepVersion[];
};
type Wizard = {
  project: {
    id: string;
    title: string;
    status: string;
    currentVersion: number;
  };
  steps: Step[];
  readiness: {
    approvals: { scope: string; status: string }[];
    artifacts: { unreviewed: number; blocked: number };
    projectMedia: { pending: number; blocked: number };
    mediaCoverage: { gaps: number };
  };
};

class WizardError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function fetchWizard(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  });
  if (!response.ok) {
    if (response.status === 409) {
      throw new WizardError('This step was changed in another tab or is no longer editable.', 409);
    }
    if (response.status === 401) {
      throw new WizardError('Your admin session expired. Please sign in again.', 401);
    }
    if (response.status === 404) throw new WizardError('Project not found.', 404);
    if (response.status === 400) throw new WizardError('Invalid wizard request.', 400);
    throw new WizardError('The wizard service is temporarily unavailable.', response.status);
  }
  return response.json() as Promise<unknown>;
}

const versionReasonLabels: Record<StepVersion['reason'], string> = {
  submitted: 'Submitted for review',
  checkpoint: 'Saved version',
  regenerated: 'Regenerated content',
};
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' });

/** Saves pending notes now; resolves false when they could not be saved. */
type Flush = () => Promise<boolean>;

function StepEditor({
  projectId,
  step,
  readonly,
  onSaved,
  onStatus,
  onReload,
  registerFlush,
}: {
  projectId: string;
  step: Step;
  readonly: boolean;
  onSaved: (next: Step) => void;
  onStatus: (state: SaveState) => void;
  onReload: () => Promise<void>;
  registerFlush: (flush: Flush | null) => void;
}) {
  const [notes, setNotes] = useState(step.notes);
  const [savedNotes, setSavedNotes] = useState(step.notes);
  const [revision, setRevision] = useState(step.editRevision);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<WizardError | null>(null);
  const [conflict, setConflict] = useState(false);
  const [lastSaved, setLastSaved] = useState(step.updatedAt);
  const [reviewState, setReviewState] = useState(step.reviewState);
  const [versions, setVersions] = useState(step.versions);
  const dirty = notes !== savedNotes;
  const state = saveState({ readonly, conflict, failed: !!error, saving, dirty });
  const latestVersion = versions[0];
  const checkpointReasons = readonly
    ? ['This project is read-only in its current status.']
    : !notes.trim()
      ? ['Write notes for this step first.']
      : error || conflict
        ? ['Resolve the save error first.']
        : dirty || saving
          ? ['Wait until your changes are saved.']
          : latestVersion?.notes === notes && latestVersion.reason === 'checkpoint'
            ? ['This text is already kept as a version.']
            : [];
  const missing = stepMissing(step.number, notes);
  const submitReasons = submitBlockers({
    readonly,
    dirty,
    saving,
    failed: !!error || conflict,
    notes,
    reviewState,
  });

  useEffect(() => {
    onStatus(state);
  }, [state, onStatus]);
  const path = '/api/v1/projects/' + projectId + '/wizard/steps/' + step.number;

  // Latest values for flush/unload handlers that must not re-subscribe on every keystroke.
  const live = useRef({ notes, savedNotes, revision, readonly, blocked: false });
  live.current = { notes, savedNotes, revision, readonly, blocked: !!error || conflict };
  const inflight = useRef<Promise<unknown> | null>(null);

  useEffect(() => {
    if (!dirty && !saving) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, saving]);

  const patch = useCallback(
    async (payload: Record<string, string | number>) => {
      const updated = (await fetchWizard(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })) as Step;
      setRevision(updated.editRevision);
      setLastSaved(updated.updatedAt);
      setReviewState(updated.reviewState);
      setSavedNotes(updated.notes);
      setVersions(updated.versions);
      onSaved(updated);
    },
    [path, onSaved],
  );

  useEffect(() => {
    if (readonly || !dirty || saving || error || conflict) return;
    const handle = window.setTimeout(() => {
      const capturedNotes = notes;
      const capturedRevision = revision;
      setSaving(true);
      inflight.current = patch({ expectedRevision: capturedRevision, notes: capturedNotes })
        .catch((reason: unknown) => {
          const failure =
            reason instanceof WizardError ? reason : new WizardError('Autosave failed.', 503);
          setError(failure);
          if (failure.status === 409) setConflict(true);
        })
        .finally(() => {
          inflight.current = null;
          setSaving(false);
        });
    }, 800);
    return () => window.clearTimeout(handle);
  }, [readonly, dirty, saving, error, conflict, notes, revision, patch]);

  /** Roadmap 071: save before leaving instead of only asking. */
  const flush = useCallback<Flush>(async () => {
    if (live.current.readonly) return true;
    while (inflight.current) await inflight.current;
    const now = live.current;
    if (now.blocked) return false;
    if (now.notes === now.savedNotes) return true;
    setSaving(true);
    try {
      await patch({ expectedRevision: now.revision, notes: now.notes });
      return true;
    } catch (reason) {
      const failure =
        reason instanceof WizardError ? reason : new WizardError('Autosave failed.', 503);
      setError(failure);
      if (failure.status === 409) setConflict(true);
      return false;
    } finally {
      setSaving(false);
    }
  }, [patch]);

  useEffect(() => {
    registerFlush(flush);
    return () => registerFlush(null);
  }, [flush, registerFlush]);

  // Last resort when the tab closes or the browser navigates away (back button, unmount):
  // a keepalive request still stores pending notes; the 409 check still applies.
  useEffect(() => {
    const send = () => {
      const now = live.current;
      if (now.readonly || now.blocked || now.notes === now.savedNotes || inflight.current) return;
      live.current = { ...now, savedNotes: now.notes };
      void fetch(path, {
        method: 'PATCH',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: now.revision, notes: now.notes }),
      })
        .then((response) => (response.ok ? (response.json() as Promise<Step>) : null))
        .then((updated) => {
          if (updated) onSaved(updated);
        })
        .catch(() => undefined);
    };
    window.addEventListener('pagehide', send);
    return () => {
      window.removeEventListener('pagehide', send);
      send();
    };
  }, [path, onSaved]);

  async function saveVersion() {
    if (checkpointReasons.length > 0) return;
    setSaving(true);
    try {
      await patch({ expectedRevision: revision, action: 'checkpoint' });
    } catch (reason) {
      const failure =
        reason instanceof WizardError ? reason : new WizardError('Unable to save a version.', 503);
      setError(failure);
      if (failure.status === 409) setConflict(true);
    } finally {
      setSaving(false);
    }
  }

  async function submitForReview() {
    if (submitReasons.length > 0) return;
    setSaving(true);
    try {
      await patch({ expectedRevision: revision, action: 'submit' });
    } catch (reason) {
      const failure =
        reason instanceof WizardError
          ? reason
          : new WizardError('Unable to submit for review.', 503);
      setError(failure);
      if (failure.status === 409) setConflict(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel-card wizard-editor" aria-labelledby="wizard-step-heading">
      <p className="eyebrow">Step {String(step.number).padStart(2, '0')}</p>
      <h2 id="wizard-step-heading">{step.label}</h2>
      <p className="muted">
        Editorial notes are saved to this project only. This does not run a production step.
      </p>
      <div className="wizard-editor-meta">
        <span className="project-status">{step.status}</span>
        <span className="project-status">
          {reviewState === 'submitted' ? 'Submitted · not approved' : 'Editorial draft'}
        </span>
        <span>Draft revision {revision}</span>
      </div>
      <div
        className={'step-requirements' + (missing.length ? ' has-missing' : '')}
        aria-labelledby="step-requirements-heading"
        role="group"
      >
        <h3 id="step-requirements-heading">
          {missing.length ? 'Missing input for this step' : 'Required input complete'}
        </h3>
        {missing.length ? (
          <ul>
            {missing.map((reason) => (
              <li key={reason.code}>{reason.message}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            The draft stays editable. Submit it for editorial review when it is ready.
          </p>
        )}
      </div>
      <label htmlFor="wizard-editor-notes">Editorial notes for {step.label}</label>
      <textarea
        id="wizard-editor-notes"
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        maxLength={4000}
        rows={9}
        disabled={readonly}
        placeholder="Research questions, editorial direction or next steps…"
      />
      <div className="wizard-save-state" data-save-state={state} role="status" aria-live="polite">
        {readonly
          ? 'Read-only project'
          : conflict
            ? 'Save conflict — your local notes have NOT overwritten the stored version.'
            : error
              ? 'Changes not saved.'
              : saving
                ? 'Saving changes…'
                : dirty
                  ? 'Unsaved changes — autosave starts shortly.'
                  : 'Saved to database · revision ' + revision + ' · ' + timeLabel(lastSaved)}
      </div>
      {error || conflict ? (
        // Roadmap 072: actionable state; the step list and pager stay usable.
        <UiState
          id="editor-state"
          kind={conflict ? 'edit_conflict' : uiStateKindForStatus(error?.status ?? 503)}
          detail={error?.message}
          actions={{
            sign_in: { href: '/admin/login' },
            retry: conflict
              ? undefined
              : { onClick: () => setError(null), label: 'Retry autosave' },
            reload_saved: {
              onClick: () => {
                if (
                  dirty &&
                  !window.confirm(
                    'Discard your unsaved local notes and reload the latest saved version?',
                  )
                )
                  return;
                void onReload();
              },
            },
          }}
        />
      ) : null}
      <div className="wizard-editor-actions">
        <button
          className="button button-secondary"
          type="button"
          disabled={submitReasons.length > 0}
          aria-describedby={submitReasons.length ? 'submit-blocked-reasons' : undefined}
          onClick={() => void submitForReview()}
        >
          Submit for editorial review
        </button>
        {submitReasons.length ? (
          <ul id="submit-blocked-reasons" className="gate-reasons">
            {submitReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
        <p className="muted">
          Submission records a review request, not a content, rights, render or publish approval.
        </p>
      </div>
      <div className="step-versions" role="group" aria-labelledby="step-versions-heading">
        <h3 id="step-versions-heading">Versions ({versions.length})</h3>
        <p className="muted">
          Submissions are kept automatically. Keep the current text with “Save as version”;
          restoring copies an older text into the editor and saves it as a new revision.
        </p>
        <button
          className="button button-secondary"
          type="button"
          disabled={checkpointReasons.length > 0}
          aria-describedby={checkpointReasons.length ? 'checkpoint-blocked-reasons' : undefined}
          onClick={() => void saveVersion()}
        >
          Save as version
        </button>
        {checkpointReasons.length ? (
          <ul id="checkpoint-blocked-reasons" className="gate-reasons">
            {checkpointReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
        {versions.length ? (
          <ol className="step-version-list">
            {versions.map((version) => (
              <li key={version.revision + ':' + version.reason}>
                <span>
                  <strong>Revision {version.revision}</strong> ·{' '}
                  {versionReasonLabels[version.reason]} · {timeLabel(version.savedAt)}
                </span>
                <span className="step-version-preview">
                  {version.notes.length > 140 ? version.notes.slice(0, 140) + '…' : version.notes}
                </span>
                <button
                  className="button button-secondary"
                  type="button"
                  disabled={readonly || version.notes === notes}
                  aria-label={'Restore revision ' + version.revision}
                  onClick={() => {
                    if (dirty && !window.confirm('Replace your unsaved notes with this version?'))
                      return;
                    setNotes(version.notes);
                  }}
                >
                  {version.notes === notes ? 'Current text' : 'Restore'}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">No versions kept yet.</p>
        )}
      </div>
    </section>
  );
}

/**
 * Roadmap 070: the render button stays disabled and lists every reason, each linked to
 * the step that resolves it. Even with no reasons left, rendering is not started here.
 */
function RenderReadiness({
  projectId,
  blockers,
  guard,
}: {
  projectId: string;
  blockers: GateReason[];
  guard: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <section
      id="render-readiness"
      className="panel-card render-readiness"
      aria-labelledby="render-readiness-heading"
    >
      <h2 id="render-readiness-heading">Render checklist</h2>
      <p className="muted">
        Everything below must be resolved before this version can be rendered. Drafts stay editable
        in every step.
      </p>
      <button
        className="button button-primary button-locked"
        type="button"
        disabled
        aria-describedby="render-blocked-reasons"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <rect x="3" y="7" width="10" height="7" rx="1.5" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
        </svg>
        Start render
      </button>
      <p className="muted locked-note">Locked until every item below is resolved.</p>
      <ol id="render-blocked-reasons" className="gate-reasons">
        {blockers.map((reason, i) => (
          <li key={reason.code + ':' + i} data-code={reason.code}>
            {reason.message}
            {reason.step ? (
              <>
                {' · '}
                <Link href={studioStepHref(projectId, reason.step)} onClick={guard} scroll={false}>
                  Go to step {reason.step}
                </Link>
              </>
            ) : null}
          </li>
        ))}
        {blockers.length === 0 ? (
          <li data-code="studio_render_not_connected">
            All prerequisites are met. Starting a render from the studio is not connected yet; it
            arrives with the production pipeline in a later roadmap step.
          </li>
        ) : null}
      </ol>
    </section>
  );
}

/** URL of one studio step; the studio layout keeps this component mounted across steps. */
export const studioStepHref = (projectId: string, number: number) =>
  '/admin/projects/' + encodeURIComponent(projectId) + '/studio/' + wizardStepSlugs[number - 1];

/**
 * Roadmap 069 studio (built on the 032 wizard): sidebar stepper with the seven steps,
 * one URL per step, previous/next links. All step changes are client-side navigations.
 */
export function StudioWorkspace({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const stepFromUrl = stepNumberFromSlug(pathname.split('/').at(-1) ?? '');
  const current = stepFromUrl ?? 1;
  const [wizard, setWizard] = useState<Wizard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<WizardError | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [status, setStatus] = useState<SaveState>('saved');
  const [leaving, setLeaving] = useState(false);
  const flushRef = useRef<Flush | null>(null);
  const pendingChanges = !canLeaveWithoutLoss(status);
  const selected = wizard?.steps.find((step) => step.number === current);
  const readonly =
    wizard?.project.status === 'archived' ||
    wizard?.project.status === 'approved' ||
    wizard?.project.status === 'in_review';

  useEffect(() => {
    const controller = new AbortController();
    void fetchWizard('/api/v1/projects/' + projectId + '/wizard', { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setWizard(data as Wizard);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof WizardError
              ? reason
              : new WizardError('The wizard service is temporarily unavailable.', 503),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [projectId]);

  const handleSaved = useCallback((next: Step) => {
    setWizard((prior) =>
      prior
        ? {
            ...prior,
            steps: prior.steps.map((step) => (step.number === next.number ? next : step)),
          }
        : prior,
    );
  }, []);

  const gate = wizard ? stepGateSummary(wizard.steps) : [];
  const blockers: GateReason[] = wizard
    ? renderBlockers({
        projectStatus: wizard.project.status,
        steps: wizard.steps,
        approvals: wizard.readiness.approvals,
        artifacts: wizard.readiness.artifacts,
        projectMedia: wizard.readiness.projectMedia,
        mediaCoverage: wizard.readiness.mediaCoverage,
      })
    : [];

  const handleStatus = useCallback((next: SaveState) => setStatus(next), []);
  const registerFlush = useCallback((flush: Flush | null) => {
    flushRef.current = flush;
  }, []);
  const lastSavedMs = wizard ? Math.max(0, ...wizard.steps.map((s) => Date.parse(s.updatedAt))) : 0;
  const lastSavedAt = lastSavedMs > 0 ? new Date(lastSavedMs).toISOString() : '';

  /**
   * Roadmap 071: pending notes are saved before any in-app navigation. Only if saving
   * fails (conflict, error, expired session) does the editor ask before leaving.
   */
  const guard = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!pendingChanges || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
      return;
    event.preventDefault();
    const target = new URL(event.currentTarget.href);
    setLeaving(true);
    void (flushRef.current?.() ?? Promise.resolve(true)).then((saved) => {
      setLeaving(false);
      if (!saved && !window.confirm('Your notes could not be saved. Leave and lose them?')) return;
      router.push(target.pathname + target.search, { scroll: false });
    });
  };

  // Roadmap 132: the per-video source view follows changes in the shared register.
  const [registerToken, setRegisterToken] = useState(0);
  const onRegisterChange = useCallback(() => setRegisterToken((n) => n + 1), []);
  // Roadmap 133: the handoff panel follows the latest topic snapshot of step 3.
  const [snapshotToken, setSnapshotToken] = useState<string | null>(null);
  const onSnapshotChange = useCallback((hash: string | null) => setSnapshotToken(hash), []);
  // Roadmap 139 (DEC-172): a new script draft reloads the step-5 editor.
  const [scriptToken, setScriptToken] = useState(0);
  const onScriptChange = useCallback(() => setScriptToken((n) => n + 1), []);
  // Roadmap 134: after media jobs ran, the step-4 panels reload their data.
  const [mediaToken, setMediaToken] = useState(0);
  const onMediaJobs = useCallback(() => setMediaToken((n) => n + 1), []);

  /** Roadmap 131: title, status and locks after a change in step 1, without a remount. */
  async function refreshProject() {
    try {
      setWizard((await fetchWizard('/api/v1/projects/' + projectId + '/wizard')) as Wizard);
    } catch {
      /* the next navigation reloads */
    }
  }

  async function reloadStep() {
    try {
      setError(null);
      setLoading(true);
      const refreshed = (await fetchWizard('/api/v1/projects/' + projectId + '/wizard')) as Wizard;
      setWizard(refreshed);
      setEditorKey((value) => value + 1);
      setStatus('saved');
    } catch (reason) {
      setError(
        reason instanceof WizardError
          ? reason
          : new WizardError('The wizard service is temporarily unavailable.', 503),
      );
    } finally {
      setLoading(false);
    }
  }

  // Unknown step URL: render nothing so only the not-found page is shown.
  if (stepFromUrl === null) return null;

  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin studio · Seven-step studio</span>
        </div>
      </header>
      <main className="container admin-view project-workspace">
        <p className="eyebrow">Production workspace</p>
        <h1>Video studio</h1>
        <p className="muted">
          Drafts are private and never trigger video generation or publishing.
        </p>
        <div className="project-navigation">
          <nav aria-label="Studio navigation">
            <Link href="/admin" onClick={guard}>
              Dashboard
            </Link>
            <Link href="/admin/projects" onClick={guard}>
              Projects
            </Link>
            <Link href={'/admin/projects/' + projectId} onClick={guard}>
              Project details
            </Link>
          </nav>
          <form action="/api/auth/logout" method="post">
            <button className="button button-secondary" type="submit">
              Sign out
            </button>
          </form>
        </div>
        {loading ? <p role="status">Loading saved wizard…</p> : null}
        {error ? (
          <UiState
            id="studio-load-state"
            kind={uiStateKindForStatus(error.status)}
            headingLevel={2}
            detail={error.message}
            actions={{
              sign_in: { href: '/admin/login' },
              retry: { onClick: () => void reloadStep(), disabled: loading },
              go_dashboard: { href: '/admin' },
              go_projects: { href: '/admin/projects' },
            }}
          />
        ) : null}
        {error && !wizard ? (
          // The studio stays navigable even when its data cannot be loaded.
          <nav aria-label="Studio steps" className="wizard-steps studio-fallback-steps">
            <ol className="studio-step-list">
              {wizardSteps.map((label, index) => (
                <li key={label}>
                  <Link
                    href={studioStepHref(projectId, index + 1)}
                    className={'wizard-step-button' + (index + 1 === current ? ' selected' : '')}
                    aria-current={index + 1 === current ? 'step' : undefined}
                    scroll={false}
                  >
                    <span className="wizard-step-numeral">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span>
                      <strong>{label}</strong>
                      <small>Not loaded</small>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
        ) : null}
        {!loading && wizard ? (
          <>
            <div className="wizard-title">
              <h2>{wizard.project.title}</h2>
              <span className="project-status">
                Project revision {wizard.project.currentVersion}
              </span>
            </div>
            <p className="studio-save-indicator" data-save-state={leaving ? 'saving' : status}>
              <span className="save-dot" aria-hidden="true" />
              <strong>{leaving ? 'Saving before leaving…' : saveStateLabels[status]}</strong>
              {lastSavedAt ? <span> · Last saved {timeLabel(lastSavedAt)}</span> : null}
            </p>
            <p className="render-readiness-summary" role="status">
              {blockers.length === 0
                ? 'Before render: nothing is missing.'
                : 'Before render: ' +
                  blockers.length +
                  (blockers.length === 1 ? ' item is' : ' items are') +
                  ' still missing.'}{' '}
              {current !== 7 ? (
                <Link href={studioStepHref(projectId, 7)} onClick={guard} scroll={false}>
                  View render checklist
                </Link>
              ) : null}
            </p>
            <div className="wizard-content">
              <nav aria-label="Studio steps" className="wizard-steps">
                <ol className="studio-step-list">
                  {wizard.steps.map((step) => (
                    <li key={step.number}>
                      <Link
                        href={studioStepHref(projectId, step.number)}
                        className={
                          'wizard-step-button' + (step.number === current ? ' selected' : '')
                        }
                        aria-current={step.number === current ? 'step' : undefined}
                        onClick={guard}
                        scroll={false}
                      >
                        <span className="wizard-step-numeral">
                          {String(step.number).padStart(2, '0')}
                        </span>
                        <span>
                          <strong>{step.label}</strong>
                          <small>
                            {step.reviewState === 'submitted' ? 'Review requested' : step.status}
                          </small>
                          <small
                            className={'gate-badge gate-' + gate[step.number - 1]?.state}
                            data-gate={gate[step.number - 1]?.state}
                          >
                            {gate[step.number - 1]?.state === 'missing'
                              ? 'Missing input'
                              : gate[step.number - 1]?.state === 'submitted'
                                ? 'Submitted'
                                : 'Input complete'}
                          </small>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              </nav>
              {selected ? (
                <div>
                  <StepEditor
                    key={selected.number + ':' + editorKey}
                    step={selected}
                    projectId={projectId}
                    readonly={!!readonly}
                    onSaved={handleSaved}
                    onStatus={handleStatus}
                    onReload={reloadStep}
                    registerFlush={registerFlush}
                  />
                  {current === 1 ? (
                    <ProjectBasics
                      projectId={projectId}
                      readonly={!!readonly}
                      onChanged={() => void refreshProject()}
                    />
                  ) : null}
                  {current === 2 ? (
                    <>
                      <ProjectSources projectId={projectId} refreshToken={registerToken} />
                      <SourceRegister onRegisterChange={onRegisterChange} />
                    </>
                  ) : null}
                  {current === 3 ? (
                    <>
                      <DiscoverTopics
                        projectId={projectId}
                        readonly={!!readonly}
                        onSnapshotChange={onSnapshotChange}
                      />
                      <ResearchHandoff projectId={projectId} refreshToken={snapshotToken} />
                      <DependencyPanel key={snapshotToken} projectId={projectId} change="topic" />
                    </>
                  ) : null}
                  {current === 4 ? (
                    <>
                      <MediaWorkflowPanel
                        projectId={projectId}
                        readonly={!!readonly}
                        onRan={onMediaJobs}
                      />
                      <MediaGallery key={mediaToken} projectId={projectId} readonly={!!readonly} />
                      <DependencyPanel
                        key={'d' + mediaToken}
                        projectId={projectId}
                        change="media"
                      />
                    </>
                  ) : null}
                  {current === 5 ? (
                    <>
                      <ScriptDraftPanel
                        projectId={projectId}
                        readonly={!!readonly}
                        onChanged={onScriptChange}
                      />
                      <ScriptStudio key={scriptToken} projectId={projectId} readonly={!!readonly} />
                      <DependencyPanel
                        key={'d' + scriptToken}
                        projectId={projectId}
                        change="script"
                      />
                    </>
                  ) : null}
                  {current === 6 ? (
                    <>
                      <VoiceStudio projectId={projectId} readonly={!!readonly} />
                      <DependencyPanel projectId={projectId} change="voice" />
                    </>
                  ) : null}
                  <nav className="studio-pager" aria-label="Previous and next step">
                    {current > 1 ? (
                      <Link
                        className="button button-secondary"
                        href={studioStepHref(projectId, current - 1)}
                        onClick={guard}
                        rel="prev"
                      >
                        ← {wizard.steps[current - 2]?.label}
                      </Link>
                    ) : (
                      <span />
                    )}
                    <span className="muted">
                      Step {current} of {wizard.steps.length}
                    </span>
                    {current < wizard.steps.length ? (
                      <Link
                        className="button button-primary"
                        href={studioStepHref(projectId, current + 1)}
                        onClick={guard}
                        rel="next"
                      >
                        {wizard.steps[current]?.label} →
                      </Link>
                    ) : (
                      <span />
                    )}
                  </nav>
                  {current === 7 ? (
                    <>
                      <RenderNarration projectId={projectId} />
                      <ScenePlanPanel projectId={projectId} />
                      <RenderPreflightPanel projectId={projectId} />
                      <RenderControlPanel projectId={projectId} />
                      <DependencyPanel projectId={projectId} full />
                      <ProductionLogPanel projectId={projectId} />
                      <RenderReadiness projectId={projectId} blockers={blockers} guard={guard} />
                    </>
                  ) : null}
                  <div className="wizard-reload">
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => {
                        if (
                          pendingChanges &&
                          !window.confirm('Discard unsaved notes and reload the saved wizard?')
                        )
                          return;
                        void reloadStep();
                      }}
                    >
                      Reload latest saved wizard
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </main>
    </>
  );
}

/** 032 name kept for existing imports. */
export const WizardWorkspace = StudioWorkspace;
