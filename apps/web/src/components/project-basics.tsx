'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  LANGUAGE_LABELS,
  NOTE_MAX,
  projectLanguages,
  TARGET_MINUTES_MAX,
  TARGET_MINUTES_MIN,
  TITLE_MAX,
  type ProjectLanguage,
} from '@bluedotatlas/core/project-brief';
import {
  REASON_MAX,
  REASON_MIN,
  STAGE_LABELS,
  type LifecycleStage,
} from '@bluedotatlas/core/project-lifecycle';

/**
 * Roadmap 131 (DEC-162): studio step 1 "New Video". The project basics (title, language,
 * target length, note) are versioned on the server; below them the real project lifecycle
 * (130) with its stage, health and every possible move with the reasons it is blocked.
 */
type Brief = {
  title: string;
  status: string;
  revision: number;
  language: ProjectLanguage;
  targetMinutes: number | null;
  note: string | null;
  updatedAt: string;
  locked: boolean;
};
type Reason = { code: string; message: string };
type Move = { to: LifecycleStage; kind: string; allowed: boolean; blockers: Reason[] };
type Lifecycle = {
  stage: LifecycleStage;
  since: string | null;
  projectStatus: string;
  health: { status: 'ok' | 'stale'; reasons: Reason[]; suggestedBack: LifecycleStage | null };
  moves: Move[];
  history: {
    seq: number;
    from: LifecycleStage;
    to: LifecycleStage;
    kind: string;
    reason: string | null;
    createdAt: string;
  }[];
};

const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const KIND_LABEL: Record<string, string> = {
  forward: 'Move to',
  retry: 'Retry:',
  back: 'Go back to',
  archive: 'Archive project',
};

export function ProjectBasics({
  projectId,
  readonly,
  onChanged,
}: {
  projectId: string;
  readonly: boolean;
  onChanged?: () => void;
}) {
  const base = `/api/v1/projects/${projectId}`;
  const [brief, setBrief] = useState<Brief | null>(null);
  const [life, setLife] = useState<Lifecycle | null>(null);
  const [failed, setFailed] = useState('');
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<ProjectLanguage>('en');
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const fill = (b: Brief) => {
    setBrief(b);
    setTitle(b.title);
    setLanguage(b.language);
    setMinutes(b.targetMinutes === null ? '' : String(b.targetMinutes));
    setNote(b.note ?? '');
  };

  const load = useCallback(async () => {
    const [b, l] = await Promise.all([
      fetch(base + '/brief', { cache: 'no-store' }).catch(() => null),
      fetch(base + '/lifecycle', { cache: 'no-store' }).catch(() => null),
    ]);
    const bb = await b?.json().catch(() => null);
    const lb = await l?.json().catch(() => null);
    if (!b?.ok || !l?.ok) {
      setFailed(problemText(!b?.ok ? bb : lb));
      return;
    }
    setFailed('');
    fill(bb as Brief);
    setLife(lb as Lifecycle);
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!brief) return;
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch(base + '/brief', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title,
          language,
          targetMinutes: minutes.trim() ? Number(minutes) : null,
          note: note.trim() ? note : null,
          expectedRevision: brief.revision,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setNotice(problemText(body));
        if (res.status === 409) await load();
        return;
      }
      const next = body as Brief & { saved: boolean };
      fill(next);
      setNotice(
        next.saved ? `Project basics saved (revision ${next.revision}).` : 'Nothing changed.',
      );
      if (next.saved) onChanged?.();
    } finally {
      setBusy(false);
    }
  }

  async function move(m: Move) {
    if (!life) return;
    setBusy(true);
    setNotice('');
    try {
      const needsReason = m.kind === 'back' || m.kind === 'archive';
      const res = await fetch(base + '/lifecycle', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          to: m.to,
          expectedStage: life.stage,
          ...(needsReason ? { reason } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const blockers = (body as { error?: { details?: { blockers?: Reason[] } } } | null)?.error
          ?.details?.blockers;
        setNotice(blockers?.length ? blockers.map((b) => b.message).join('; ') : problemText(body));
        await load();
        return;
      }
      setReason('');
      await load();
      setNotice(`The project is now “${STAGE_LABELS[(body as Lifecycle).stage]}”.`);
      onChanged?.();
    } finally {
      setBusy(false);
    }
  }

  const locked = readonly || !!brief?.locked;
  const reasonOk = reason.trim().length >= REASON_MIN;

  return (
    <section className="panel-card project-basics" aria-labelledby="project-basics-heading">
      <h3 id="project-basics-heading">Project basics</h3>
      {failed ? <p role="alert">{failed}</p> : null}
      {brief ? (
        <form onSubmit={save} className="basics-form" data-brief-revision={brief.revision}>
          <label htmlFor="basics-title">Working title</label>
          <input
            id="basics-title"
            value={title}
            maxLength={TITLE_MAX}
            required
            disabled={locked || busy}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label htmlFor="basics-language">Language of the film</label>
          <select
            id="basics-language"
            value={language}
            disabled={locked || busy}
            onChange={(e) => setLanguage(e.target.value as ProjectLanguage)}
          >
            {projectLanguages.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABELS[l]}
              </option>
            ))}
          </select>
          <label htmlFor="basics-minutes">Target length in minutes (optional)</label>
          <input
            id="basics-minutes"
            type="number"
            inputMode="numeric"
            min={TARGET_MINUTES_MIN}
            max={TARGET_MINUTES_MAX}
            step={1}
            value={minutes}
            disabled={locked || busy}
            onChange={(e) => setMinutes(e.target.value)}
          />
          <label htmlFor="basics-note">Note (optional)</label>
          <textarea
            id="basics-note"
            rows={3}
            maxLength={NOTE_MAX}
            value={note}
            disabled={locked || busy}
            onChange={(e) => setNote(e.target.value)}
          />
          <p className="muted">
            {brief.revision
              ? `Revision ${brief.revision} · saved ${when(brief.updatedAt)}`
              : 'Created before step 1 had basics: defaults apply until you save.'}
            {brief.locked ? ' · locked while the project is in review, approved or archived' : ''}
          </p>
          <button
            className="button button-primary"
            type="submit"
            disabled={locked || busy || !title.trim()}
          >
            Save project basics
          </button>
        </form>
      ) : null}

      {life ? (
        <div
          className="lifecycle"
          data-lifecycle-stage={life.stage}
          data-lifecycle-health={life.health.status}
        >
          <h4>
            Project stage: <strong>{STAGE_LABELS[life.stage]}</strong>
          </h4>
          <p className="muted">
            {life.since ? 'Since ' + when(life.since) : 'No stage change yet'} · project status{' '}
            {life.projectStatus.replace('_', ' ')}
          </p>
          {life.health.status === 'stale' ? (
            <p className="lifecycle-stale" role="status">
              This stage no longer holds: {life.health.reasons.map((r) => r.message).join('; ')}.
              {life.health.suggestedBack
                ? ` Go back to “${STAGE_LABELS[life.health.suggestedBack]}”.`
                : ''}
            </p>
          ) : null}
          {life.moves.length ? (
            <>
              <ul className="lifecycle-moves">
                {life.moves.map((m) => (
                  <li key={m.to + m.kind} data-move={m.to} data-move-allowed={m.allowed}>
                    <button
                      type="button"
                      className={
                        m.kind === 'forward' || m.kind === 'retry'
                          ? 'button button-primary'
                          : 'button button-secondary'
                      }
                      // Moves follow the server's lifecycle, not the studio's edit lock:
                      // review and approval happen while editing is locked.
                      disabled={
                        busy ||
                        !m.allowed ||
                        ((m.kind === 'back' || m.kind === 'archive') && !reasonOk)
                      }
                      onClick={() => void move(m)}
                    >
                      {m.kind === 'archive'
                        ? KIND_LABEL.archive
                        : `${KIND_LABEL[m.kind]} ${STAGE_LABELS[m.to]}`}
                    </button>
                    {m.blockers.length ? (
                      <span className="muted">
                        {' '}
                        – {m.blockers.map((b) => b.message).join('; ')}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
              {life.moves.some((m) => m.kind === 'back' || m.kind === 'archive') ? (
                <>
                  <label htmlFor="lifecycle-reason">
                    Reason for going back or archiving ({REASON_MIN}–{REASON_MAX} characters)
                  </label>
                  <input
                    id="lifecycle-reason"
                    value={reason}
                    maxLength={REASON_MAX}
                    disabled={busy}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </>
              ) : null}
            </>
          ) : (
            <p className="muted">No further moves: the project is archived.</p>
          )}
          {life.history.length ? (
            <details>
              <summary>Stage history ({life.history.length})</summary>
              <ol className="lifecycle-history">
                {life.history.map((e) => (
                  <li key={e.seq}>
                    {when(e.createdAt)}: {STAGE_LABELS[e.from]} → {STAGE_LABELS[e.to]}
                    {e.reason ? ` – “${e.reason}”` : ''}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="basics-notice">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
