'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { stepNumberFromSlug, wizardStepSlugs, wizardSteps } from '@bluedotatlas/core/status';
import { uiStateKindForStatus } from '@bluedotatlas/core/ui-states';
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

type Wizard = {
  project: { id: string; title: string; status: string; currentVersion: number };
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
    if (response.status === 401) {
      throw new WizardError('Your admin session expired. Please sign in again.', 401);
    }
    if (response.status === 404) throw new WizardError('Project not found.', 404);
    if (response.status === 400) throw new WizardError('Invalid wizard request.', 400);
    throw new WizardError('The wizard service is temporarily unavailable.', response.status);
  }
  return response.json() as Promise<unknown>;
}

/** URL of one studio step; the studio layout keeps this component mounted across steps. */
export const studioStepHref = (projectId: string, number: number) =>
  '/admin/projects/' + encodeURIComponent(projectId) + '/studio/' + wizardStepSlugs[number - 1];

/**
 * The expert view (069 studio, cleaned up in 159): the seven production steps with their
 * real panels, one URL per step, previous/next links. The guided production wizard (159)
 * is the normal way through; this view is for manual corrections.
 */
export function StudioWorkspace({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const stepFromUrl = stepNumberFromSlug(pathname.split('/').at(-1) ?? '');
  const current = stepFromUrl ?? 1;
  const [wizard, setWizard] = useState<Wizard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<WizardError | null>(null);
  const readonly =
    wizard?.project.status === 'archived' ||
    wizard?.project.status === 'approved' ||
    wizard?.project.status === 'in_review';

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setError(null);
        const data = (await fetchWizard('/api/v1/projects/' + projectId + '/wizard', {
          ...(signal ? { signal } : {}),
        })) as Wizard;
        if (!signal?.aborted) setWizard(data);
      } catch (reason) {
        if (signal?.aborted) return;
        setError(
          reason instanceof WizardError
            ? reason
            : new WizardError('The wizard service is temporarily unavailable.', 503),
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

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

  // Unknown step URL: render nothing so only the not-found page is shown.
  if (stepFromUrl === null) return null;

  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin · Expert view</span>
        </div>
      </header>
      <main className="container admin-view project-workspace">
        <div className="project-navigation">
          <nav aria-label="Studio navigation">
            <Link href="/admin">Dashboard</Link>
            <Link href="/admin/projects">Projects</Link>
            <Link href={'/admin/projects/' + projectId}>Project details</Link>
            <Link href={'/admin/projects/' + projectId + '/produce'}>Production wizard</Link>
          </nav>
          <form action="/api/auth/logout" method="post">
            <button className="button button-secondary" type="submit">
              Sign out
            </button>
          </form>
        </div>
        <h1>{wizard?.project.title ?? 'Expert view'}</h1>
        {loading ? (
          <p role="status" className="loading">
            Loading…
          </p>
        ) : null}
        {error ? (
          <UiState
            id="studio-load-state"
            kind={uiStateKindForStatus(error.status)}
            headingLevel={2}
            detail={error.message}
            actions={{
              sign_in: { href: '/admin/login' },
              retry: { onClick: () => void load(), disabled: loading },
              go_dashboard: { href: '/admin' },
              go_projects: { href: '/admin/projects' },
            }}
          />
        ) : null}
        <div className="wizard-content">
          <nav aria-label="Studio steps" className="wizard-steps">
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
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
          {!loading && wizard ? (
            <div>
              <h2 className="studio-step-heading">{wizardSteps[current - 1]}</h2>
              {current === 1 ? (
                <ProjectBasics
                  projectId={projectId}
                  readonly={!!readonly}
                  onChanged={() => void load()}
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
                  <DependencyPanel key={'d' + mediaToken} projectId={projectId} change="media" />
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
                  <DependencyPanel key={'d' + scriptToken} projectId={projectId} change="script" />
                </>
              ) : null}
              {current === 6 ? (
                <>
                  <VoiceStudio projectId={projectId} readonly={!!readonly} />
                  <DependencyPanel projectId={projectId} change="voice" />
                </>
              ) : null}
              {current === 7 ? (
                <>
                  <RenderNarration projectId={projectId} />
                  <ScenePlanPanel projectId={projectId} />
                  <RenderPreflightPanel projectId={projectId} />
                  <RenderControlPanel projectId={projectId} />
                  <DependencyPanel projectId={projectId} full />
                  <ProductionLogPanel projectId={projectId} />
                </>
              ) : null}
              <nav className="studio-pager" aria-label="Previous and next step">
                {current > 1 ? (
                  <Link
                    className="button button-secondary"
                    href={studioStepHref(projectId, current - 1)}
                    rel="prev"
                  >
                    ← {wizardSteps[current - 2]}
                  </Link>
                ) : (
                  <span />
                )}
                <span className="muted">
                  Step {current} of {wizardSteps.length}
                </span>
                {current < wizardSteps.length ? (
                  <Link
                    className="button button-primary"
                    href={studioStepHref(projectId, current + 1)}
                    rel="next"
                  >
                    {wizardSteps[current]} →
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            </div>
          ) : null}
        </div>
      </main>
    </>
  );
}

/** 032 name kept for existing imports. */
export const WizardWorkspace = StudioWorkspace;
