'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { stepNumberFromSlug, wizardStepSlugs } from '@bluedotatlas/core/status';
import {
  renderBlockers,
  stepGateSummary,
  stepMissing,
  submitBlockers,
  type GateReason,
} from '@bluedotatlas/core/gating';
import { BrandMark } from './brand-mark';

type Step = {
  number: number;
  label: string;
  status: string;
  notes: string;
  editRevision: number;
  reviewState: 'draft' | 'submitted';
  updatedAt: string;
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

function StepEditor({
  projectId,
  step,
  readonly,
  onSaved,
  onBusy,
  onReload,
}: {
  projectId: string;
  step: Step;
  readonly: boolean;
  onSaved: (next: Step) => void;
  onBusy: (pending: boolean) => void;
  onReload: () => Promise<void>;
}) {
  const [notes, setNotes] = useState(step.notes);
  const [savedNotes, setSavedNotes] = useState(step.notes);
  const [revision, setRevision] = useState(step.editRevision);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<WizardError | null>(null);
  const [conflict, setConflict] = useState(false);
  const [lastSaved, setLastSaved] = useState(step.updatedAt);
  const [reviewState, setReviewState] = useState(step.reviewState);
  const dirty = notes !== savedNotes;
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
    onBusy(dirty || saving || error !== null);
  }, [dirty, saving, error, onBusy]);
  const path = '/api/v1/projects/' + projectId + '/wizard/steps/' + step.number;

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
      void patch({ expectedRevision: capturedRevision, notes: capturedNotes })
        .catch((reason: unknown) => {
          const failure =
            reason instanceof WizardError ? reason : new WizardError('Autosave failed.', 503);
          setError(failure);
          if (failure.status === 409) setConflict(true);
        })
        .finally(() => setSaving(false));
    }, 800);
    return () => window.clearTimeout(handle);
  }, [readonly, dirty, saving, error, conflict, notes, revision, patch]);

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
      <div className="wizard-save-state" role="status" aria-live="polite">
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
                  : 'Saved to database · ' + new Date(lastSaved).toLocaleTimeString('en-GB')}
      </div>
      {error ? (
        <div className="auth-error" role="alert">
          <p>{error.message}</p>
          {conflict ? (
            <p>
              Copy your local notes first if needed. Reloading will replace them with the stored
              version.
            </p>
          ) : null}
          {error.status === 401 ? <Link href="/admin/login">Sign in</Link> : null}
          {!conflict && error.status !== 401 ? (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => setError(null)}
            >
              Retry autosave
            </button>
          ) : null}
        </div>
      ) : null}
      {error || conflict ? (
        <button
          className="button button-secondary"
          type="button"
          onClick={() => {
            if (
              dirty &&
              !window.confirm(
                'Discard your unsaved local notes and reload the latest saved version?',
              )
            )
              return;
            void onReload();
          }}
        >
          Discard and reload stored version
        </button>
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
        className="button button-primary"
        type="button"
        disabled
        aria-describedby="render-blocked-reasons"
      >
        Start render
      </button>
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
  const stepFromUrl = stepNumberFromSlug(pathname.split('/').at(-1) ?? '');
  const current = stepFromUrl ?? 1;
  const [wizard, setWizard] = useState<Wizard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editorKey, setEditorKey] = useState(0);
  const [pendingChanges, setPendingChanges] = useState(false);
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
          setError(reason instanceof Error ? reason.message : 'Wizard unavailable.');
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
      })
    : [];

  const handleBusy = useCallback((pending: boolean) => setPendingChanges(pending), []);

  /** Unsaved or failed notes: ask before any navigation away from the current step. */
  const guard = (event: MouseEvent<HTMLAnchorElement>) => {
    if (pendingChanges && !window.confirm('You have unsaved notes. Leave this step?'))
      event.preventDefault();
  };

  async function reloadStep() {
    try {
      setError('');
      const refreshed = (await fetchWizard('/api/v1/projects/' + projectId + '/wizard')) as Wizard;
      setWizard(refreshed);
      setEditorKey((value) => value + 1);
      setPendingChanges(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to reload wizard.');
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
          <p className="auth-error" role="alert">
            {error}
          </p>
        ) : null}
        {!loading && wizard ? (
          <>
            <div className="wizard-title">
              <h2>{wizard.project.title}</h2>
              <span className="project-status">
                Project revision {wizard.project.currentVersion}
              </span>
            </div>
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
                    onBusy={handleBusy}
                    onReload={reloadStep}
                  />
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
                    <RenderReadiness projectId={projectId} blockers={blockers} guard={guard} />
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
