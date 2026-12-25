'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  GUIDED_STEPS,
  guidedStepIndex,
  PLACEHOLDER_TITLE,
  RESEARCH_MAX_BACKGROUND_ROUNDS,
  type GuidedStepSlug,
} from '@bluedotatlas/core/guided-wizard';
import { trafficLight } from '@bluedotatlas/core/discover';
import type { Scorecard } from '@bluedotatlas/core/scorecard';
import { TOPIC_CATEGORIES, type TopicCategory } from '@bluedotatlas/core/taxonomy';
import { BrandMark } from './brand-mark';
import { GuidedMedia } from './guided-media';
import { GuidedScript } from './guided-script';
import { GuidedPublish } from './guided-publish';
import { AUTOSTART_KEY, GuidedVideo } from './guided-video';
import { GuidedVoice } from './guided-voice';

/**
 * Roadmap 159 (DEC-181): the guided production wizard. Eight steps with one main action
 * each: topic → title → research → script → media → voice → video → publish. Research runs
 * as one action (news facts, background until the film is long enough, frozen snapshot).
 * Script (DEC-182) runs in one pass with one approval; media (DEC-183) in two actions (find,
 * then confirm the rights); voice (DEC-184) is created and approved, and its approval leads
 * straight into "Generate video" (scene plan, checks and render in one action).
 */

type Project = {
  title: string;
  status: string;
  revision: number;
  language: string;
  targetMinutes: number | null;
  note: string | null;
  locked: boolean;
};
type Estimate = {
  facts: number;
  background: number;
  plannedSeconds: number;
  ready: boolean;
  longEnough: boolean;
};
type Research = {
  targetSeconds: number;
  topic: { key: string; id: string; label: string } | null;
  claims: { total: number; news: number; background: number };
  live: Estimate | null;
  snapshot: (Estimate & { version: number }) | null;
};
type Topic = {
  key: string;
  label: string;
  itemCount: number;
  independentOrigins: number;
  lastPublishedAt: string | null;
  taxonomy: { primaryCategory: TopicCategory | null };
  scorecard: Scorecard;
  members: { title: string }[];
};

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init }).catch(
    () => null,
  );
  const json = (await res?.json().catch(() => null)) as Record<string, unknown> | null;
  const body = (json && 'data' in json && !('error' in json) ? json.data : json) as unknown;
  return { status: res?.status ?? 0, body };
}
const post = (path: string, body: unknown) =>
  api(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const problemText = (body: unknown, fallback: string) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? fallback;

export const minutes = (seconds: number) => Math.round(seconds / 6) / 10;
const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      })
    : '–';

export const guidedHref = (projectId: string, slug: GuidedStepSlug) =>
  '/admin/projects/' + encodeURIComponent(projectId) + '/produce/' + slug;

export function GuidedWizard({ projectId, step }: { projectId: string; step: GuidedStepSlug }) {
  const router = useRouter();
  const [project, setProject] = useState<Project | null>(null);
  const [research, setResearch] = useState<Research | null>(null);
  const [researchLoaded, setResearchLoaded] = useState(false);
  const [scriptApproved, setScriptApproved] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [voiceApproved, setVoiceApproved] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [publishApproved, setPublishApproved] = useState(false);
  const [renderStarted, setRenderStarted] = useState(false);
  const [failed, setFailed] = useState('');
  const base = '/api/v1/projects/' + projectId;

  // The project comes first and shows the step at once; the step ticks fill in as each
  // status answers (a slow status never holds the page back).
  const load = useCallback(async () => {
    const status = [
      api(base + '/research').then((r) => {
        setResearch(r.status === 200 ? (r.body as Research) : null);
        setResearchLoaded(true);
      }),
      api(base + '/script/approval').then((a) =>
        setScriptApproved(
          a.status === 200 &&
            !!(a.body as { approval?: { approved?: boolean } }).approval?.approved,
        ),
      ),
      api(base + '/voice/approval').then((v) => {
        const voice = v.body as {
          status?: string;
          latest?: { decision?: string } | null;
        } | null;
        setVoiceApproved(
          v.status === 200 && voice?.status === 'current' && voice.latest?.decision === 'approved',
        );
      }),
      api(base + '/renders').then((j) => {
        const latest = (j.body as { items?: { status: string; outdated: string[] }[] } | null)
          ?.items?.[0];
        const current = !!latest && !latest.outdated.length;
        setVideoReady(j.status === 200 && current && latest!.status === 'succeeded');
        setRenderStarted(
          j.status === 200 &&
            current &&
            ['queued', 'running', 'succeeded'].includes(latest!.status),
        );
      }),
      api(base + '/publish').then((u) => {
        const pkg = (u.body as { saved?: { status?: string; current?: boolean } | null } | null)
          ?.saved;
        setPublishApproved(u.status === 200 && pkg?.status === 'approved' && !!pkg.current);
      }),
    ];
    const p = await api(base + '/brief');
    if (p.status !== 200) {
      setFailed(
        p.status === 404
          ? 'This project does not exist.'
          : p.status === 401
            ? 'Your session ended. Please sign in again.'
            : 'The project could not be loaded. Please reload the page.',
      );
      return;
    }
    setFailed('');
    setProject(p.body as Project);
    await Promise.all(status);
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  const index = guidedStepIndex(step);
  const go = (slug: GuidedStepSlug) => router.push(guidedHref(projectId, slug), { scroll: true });
  const readonly = !!project?.locked;
  const done: Record<GuidedStepSlug, boolean> = {
    topic: !!research?.topic,
    title: !!project && project.title !== PLACEHOLDER_TITLE,
    research: !!research?.snapshot?.ready,
    script: scriptApproved,
    // A current render needs the media, so it also counts when step 5 is not open.
    media: mediaReady || renderStarted,
    voice: voiceApproved,
    video: videoReady,
    publish: publishApproved,
  };

  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin · Production wizard</span>
        </div>
      </header>
      <main className="container admin-view guided-wizard" data-guided-step={step}>
        <div className="project-navigation">
          <nav aria-label="Wizard navigation">
            <Link href="/admin">Dashboard</Link>
            <Link href="/admin/projects">Projects</Link>
            <Link href={'/admin/projects/' + projectId + '/studio/new-video'}>Expert view</Link>
          </nav>
        </div>
        <h1 data-guided-title>{project?.title ?? 'Production wizard'}</h1>
        {failed ? (
          <p role="alert" className="form-error">
            {failed}
          </p>
        ) : null}
        <nav aria-label="Wizard steps">
          <ol className="guided-steps">
            {GUIDED_STEPS.map((s, i) => (
              <li
                key={s.slug}
                data-step-state={i === index ? 'current' : done[s.slug] ? 'done' : 'open'}
              >
                <Link
                  href={guidedHref(projectId, s.slug)}
                  aria-current={i === index ? 'step' : undefined}
                >
                  <span className="guided-step-number">
                    {done[s.slug] && i !== index ? '✓' : i + 1}
                  </span>
                  {s.label}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        {!project && !failed ? (
          <section className="guided-panel">
            <p role="status" className="loading" data-guided-loading>
              Loading the project…
            </p>
          </section>
        ) : null}
        {project ? (
          <section className="guided-panel" aria-labelledby="guided-step-heading">
            <h2 id="guided-step-heading">
              {index + 1}. {GUIDED_STEPS[index]!.label}
            </h2>
            {step === 'topic' ? (
              <TopicStep
                projectId={projectId}
                readonly={readonly}
                chosen={research?.topic?.key ?? null}
                onChosen={async () => {
                  await load();
                  go('title');
                }}
              />
            ) : null}
            {step === 'title' && !researchLoaded ? (
              <p role="status" className="loading">
                Loading the topic…
              </p>
            ) : null}
            {step === 'title' && researchLoaded ? (
              <TitleStep
                projectId={projectId}
                project={project}
                suggestion={research?.topic?.label ?? null}
                readonly={readonly}
                onSaved={async () => {
                  await load();
                  go('research');
                }}
              />
            ) : null}
            {step === 'research' ? (
              <ResearchStep
                projectId={projectId}
                research={research}
                readonly={readonly}
                reload={load}
                onNext={() => go('script')}
              />
            ) : null}
            {step === 'script' ? (
              <GuidedScript
                projectId={projectId}
                snapshotVersion={research?.snapshot?.facts ? research.snapshot.version : null}
                readonly={readonly}
                onApproved={load}
                onNext={() => go('media')}
              />
            ) : null}
            {step === 'media' ? (
              <GuidedMedia
                projectId={projectId}
                readonly={readonly}
                onReady={setMediaReady}
                onNext={() => go('voice')}
              />
            ) : null}
            {step === 'voice' ? (
              <GuidedVoice
                projectId={projectId}
                readonly={readonly}
                onApproved={load}
                onNext={() => {
                  // Step 7 starts the video once when it is opened from here.
                  sessionStorage.setItem(AUTOSTART_KEY + projectId, '1');
                  go('video');
                }}
              />
            ) : null}
            {step === 'video' ? (
              <GuidedVideo projectId={projectId} readonly={readonly} onNext={() => go('publish')} />
            ) : null}
            {step === 'publish' ? (
              <GuidedPublish projectId={projectId} readonly={readonly} onApproved={load} />
            ) : null}
          </section>
        ) : null}
      </main>
    </>
  );
}

/** Step 1: the suggested topics, best first; one click chooses and moves on. */
function TopicStep({
  projectId,
  readonly,
  chosen,
  onChosen,
}: {
  projectId: string;
  readonly: boolean;
  chosen: string | null;
  onChosen: () => Promise<void>;
}) {
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void api('/api/v1/topic-clusters?sort=score&limit=24').then((r) => {
      if (r.status === 200) setTopics((r.body as { clusters: Topic[] }).clusters);
      else setError('The topic suggestions could not be loaded. Please reload the page.');
    });
  }, []);

  async function choose(key: string) {
    setBusy(key);
    setError('');
    const r = await api('/api/v1/projects/' + projectId + '/topic', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topicKey: key }),
    });
    if (r.status !== 200) {
      setBusy('');
      setError(problemText(r.body, 'The topic could not be chosen. Please try again.'));
      return;
    }
    await onChosen();
    setBusy('');
  }

  return (
    <>
      <p className="muted">
        Topics from the news sources, most suitable first. Choose one to continue.
      </p>
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      {topics === null && !error ? (
        <p role="status" className="loading">
          Loading topics…
        </p>
      ) : null}
      {topics?.length === 0 ? (
        <p>No topics yet. They appear once the news sources have delivered reports.</p>
      ) : null}
      <ul className="guided-topics">
        {topics?.map((t) => {
          const light = trafficLight(t.scorecard);
          const selected = t.key === chosen;
          return (
            <li
              key={t.key}
              className={'guided-topic' + (selected ? ' selected' : '')}
              data-topic-key={t.key}
            >
              <div>
                <h3>{t.label}</h3>
                <p className="muted">
                  {t.taxonomy.primaryCategory
                    ? TOPIC_CATEGORIES[t.taxonomy.primaryCategory].label + ' · '
                    : ''}
                  {t.itemCount} {t.itemCount === 1 ? 'report' : 'reports'} · latest{' '}
                  {day(t.lastPublishedAt)} · <span data-light={light.light}>{light.label}</span>
                </p>
                {t.members[0] ? <p>{t.members[0].title}</p> : null}
              </div>
              <button
                type="button"
                className={selected ? 'button button-secondary' : 'button button-primary'}
                disabled={readonly || !!busy}
                onClick={() => void choose(t.key)}
                data-choose-topic
              >
                {busy === t.key ? 'Choosing…' : selected ? 'Chosen · continue' : 'Choose'}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Step 2: the film's title, suggested from the topic. */
function TitleStep({
  projectId,
  project,
  suggestion,
  readonly,
  onSaved,
}: {
  projectId: string;
  project: Project;
  suggestion: string | null;
  readonly: boolean;
  onSaved: () => Promise<void>;
}) {
  const [title, setTitle] = useState(
    project.title === PLACEHOLDER_TITLE && suggestion ? suggestion : project.title,
  );
  // The topic can answer after the project: fill the suggestion in once it arrives.
  useEffect(() => {
    if (suggestion && project.title === PLACEHOLDER_TITLE)
      setTitle((t) => (t === PLACEHOLDER_TITLE || !t.trim() ? suggestion : t));
  }, [suggestion, project.title]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    if (title.trim() !== project.title) {
      const r = await post('/api/v1/projects/' + projectId + '/brief', {
        title: title.trim(),
        language: project.language,
        targetMinutes: project.targetMinutes,
        note: project.note,
        expectedRevision: project.revision,
      });
      if (r.status !== 200 && r.status !== 201) {
        setBusy(false);
        setError(problemText(r.body, 'The title could not be saved. Please try again.'));
        return;
      }
    }
    await onSaved();
    setBusy(false);
  }

  return (
    <form onSubmit={(e) => void save(e)} className="guided-form">
      <label htmlFor="guided-title">Title of the film</label>
      <input
        id="guided-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={160}
        required
        disabled={readonly || busy}
      />
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      <div className="guided-actions">
        <button
          type="submit"
          className="button button-primary"
          disabled={readonly || busy || !title.trim()}
          data-save-title
        >
          {busy ? 'Saving…' : 'Save and continue →'}
        </button>
      </div>
    </form>
  );
}

type Progress = { key: string; text: string; state: 'running' | 'done' | 'skipped' | 'failed' };

/**
 * Step 3: research as one action. 1) facts from the topic's reports (once), 2) background
 * knowledge in rounds until the planned film reaches 8 minutes (each round reads new pages;
 * it stops when a round finds nothing new), 3) the result is frozen as the snapshot the
 * script is written from. Every call is a short request of its own.
 */
function ResearchStep({
  projectId,
  research,
  readonly,
  reload,
  onNext,
}: {
  projectId: string;
  research: Research | null;
  readonly: boolean;
  reload: () => Promise<void>;
  onNext: () => void;
}) {
  const [own, setOwn] = useState('');
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Progress[]>([]);
  const [error, setError] = useState('');
  const topic = research?.topic ?? null;
  const target = research?.targetSeconds ?? 480;

  async function run() {
    if (!topic) return;
    setBusy(true);
    setError('');
    const log: Progress[] = [];
    const show = (p: Progress) => {
      const i = log.findIndex((x) => x.key === p.key);
      if (i >= 0) log[i] = p;
      else log.push(p);
      setSteps([...log]);
    };
    const state = async () => {
      const r = await api('/api/v1/projects/' + projectId + '/research');
      return r.status === 200 ? (r.body as Research) : null;
    };
    const topicPath = '/api/v1/topic-clusters/' + encodeURIComponent(topic.key) + '/facts/';
    try {
      let now = await state();
      // 1. Facts from the reports, once per topic.
      if (!now?.claims.news) {
        show({ key: 'news', text: 'Reading the reports and extracting facts…', state: 'running' });
        const r = await post(topicPath + 'extract', { projectId });
        const n = (r.body as { created?: unknown[] } | null)?.created?.length ?? 0;
        show(
          r.status === 201
            ? { key: 'news', text: `Facts from the reports: ${n} new`, state: 'done' }
            : {
                key: 'news',
                text:
                  'Reports could not be read: ' +
                  problemText(r.body, 'unknown error') +
                  ' — continuing with background knowledge',
                state: 'failed',
              },
        );
        now = await state();
      } else {
        show({
          key: 'news',
          text: `Facts from the reports: ${now.claims.news} already there`,
          state: 'skipped',
        });
      }
      // 2. Background in rounds until the film is long enough.
      const urls = own
        .split(/\s+/)
        .map((u) => u.trim())
        .filter(Boolean)
        .slice(0, 5);
      for (let round = 1; round <= RESEARCH_MAX_BACKGROUND_ROUNDS; round++) {
        if (now?.live?.longEnough && !(round === 1 && urls.length)) break;
        const key = 'bg' + round;
        show({ key, text: `Background knowledge, round ${round}…`, state: 'running' });
        const r = await post(topicPath + 'background', {
          projectId,
          suggest: true,
          ...(round === 1 && urls.length ? { urls } : {}),
        });
        if (r.status !== 201) {
          show({
            key,
            text: 'Background round ' + round + ': ' + problemText(r.body, 'failed'),
            state: 'failed',
          });
          break;
        }
        const b = r.body as { created: unknown[]; pages: { status: string }[] };
        const read = b.pages.filter((p) => p.status === 'read').length;
        now = await state();
        show({
          key,
          text: `Background round ${round}: ${b.created.length} new facts from ${read} ${read === 1 ? 'page' : 'pages'} · film now about ${minutes(now?.live?.plannedSeconds ?? 0)} min`,
          state: 'done',
        });
        if (b.created.length === 0) break;
      }
      // 3. Freeze the material for the script.
      show({ key: 'snapshot', text: 'Saving the research for the script…', state: 'running' });
      const s = await post('/api/v1/projects/' + projectId + '/topic/snapshots', {});
      if (s.status !== 201 && s.status !== 200) {
        show({
          key: 'snapshot',
          text: 'The research could not be saved: ' + problemText(s.body, 'unknown error'),
          state: 'failed',
        });
      } else {
        show({ key: 'snapshot', text: 'Research saved for the script', state: 'done' });
      }
    } catch {
      setError('The research was interrupted. Start it again; nothing is lost.');
    } finally {
      await reload();
      setBusy(false);
    }
  }

  if (!topic) return <p>Choose a topic first (step 1).</p>;
  // The snapshot frozen at topic selection may still be empty: only a filled one is a result.
  const snap = research?.snapshot?.facts ? research.snapshot : null;
  const live = research?.live ?? null;
  const behind =
    !!snap && !!live && (live.facts !== snap.facts || live.plannedSeconds !== snap.plannedSeconds);
  return (
    <>
      <p className="muted">
        One action: facts from the reports about <strong>{topic.label}</strong>, then background
        knowledge from science institutions (NASA, NOAA, USGS …) until the material carries a film
        of at least {minutes(target)} minutes. Every fact needs an exact quote from its page;
        nothing is made up. Costs a few cents (Gemini).
      </p>
      <details className="guided-own-pages">
        <summary>Add your own explainer pages (optional)</summary>
        <label htmlFor="guided-own-urls">One address per line, up to 5</label>
        <textarea
          id="guided-own-urls"
          rows={3}
          value={own}
          onChange={(e) => setOwn(e.target.value)}
          placeholder="https://www.drought.gov/what-is-drought"
          disabled={busy}
          data-research-urls
        />
      </details>
      <div className="guided-actions">
        <button
          type="button"
          className={snap && !behind ? 'button button-secondary' : 'button button-primary'}
          disabled={readonly || busy}
          aria-busy={busy}
          onClick={() => void run()}
          data-start-research
        >
          {busy ? 'Researching…' : snap ? 'Research more' : 'Start research'}
        </button>
      </div>
      {steps.length ? (
        <ol className="guided-progress" aria-label="Research progress" aria-live="polite">
          {steps.map((s) => (
            <li key={s.key} data-progress={s.state}>
              {s.text}
            </li>
          ))}
        </ol>
      ) : null}
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      {snap && !busy ? (
        <div
          className="guided-result"
          role="status"
          data-research-facts={snap.facts}
          data-research-seconds={snap.plannedSeconds}
          data-research-long-enough={snap.longEnough}
        >
          <p>
            <strong>
              {snap.facts} facts ({snap.background} background) · material for about{' '}
              {minutes(snap.plannedSeconds)} minutes
            </strong>
          </p>
          {!snap.ready ? (
            <p className="form-error">
              Too few confirmed facts for a script yet. Add an explainer page above and research
              more, or choose another topic.
            </p>
          ) : !snap.longEnough ? (
            <p>
              Shorter than {minutes(target)} minutes: no more confirmed facts were found. You can
              add your own explainer pages and research more, or continue with a shorter film.
            </p>
          ) : null}
          {snap.ready ? (
            <div className="guided-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={onNext}
                data-research-next
              >
                Continue to script →
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
