'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 139 (DEC-172): the start of studio step 5 in the UI. Outline from the frozen brief
 * (free deterministic draft or AI), its check (114), then the script draft by the AI (115)
 * with visual intents filled in (116, free). Before this, these steps existed only as API.
 */
type Chapter = { id: string; section: string; title: string; thesis: string; claimIds: string[] };
type Issue = { chapterId: string | null; code: string; message: string };
type Outline = {
  version: number;
  origin: string;
  snapshotVersion: number;
  checkOk: boolean;
  outline: { title: string; chapters: Chapter[] };
  check: { ok: boolean; issues: Issue[]; warnings: Issue[] } | null;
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

const message = (body: Record<string, unknown> | null) =>
  (body?.error as { message?: string } | undefined)?.message ?? 'The request failed.';

const SECTION_LABEL: Record<string, string> = {
  hook: 'Hook',
  context: 'Context',
  event: 'Event',
  science: 'Science',
  consequences: 'Consequences',
  conclusion: 'Conclusion',
};

export function ScriptDraftPanel({
  projectId,
  readonly,
  onChanged,
}: {
  projectId: string;
  readonly: boolean;
  /** Called after a new script version was saved, so the script editor reloads. */
  onChanged: () => void;
}) {
  const base = '/api/v1/projects/' + projectId;
  const [outline, setOutline] = useState<Outline | null>(null);
  const [scriptVersion, setScriptVersion] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [o, s] = await Promise.all([call(base + '/outline'), call(base + '/script')]);
    setOutline(o.status === 200 ? ((o.body?.latest as Outline | null) ?? null) : null);
    setScriptVersion(
      s.status === 200 ? ((s.body?.latest as { version: number } | null)?.version ?? null) : null,
    );
    setLoaded(true);
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(label: string, work: () => Promise<string | null>) {
    setBusy(label);
    setNotice('');
    setError('');
    try {
      const failure = await work();
      if (failure) setError(failure);
    } finally {
      setBusy('');
      await load();
    }
  }

  const makeOutline = (ai: boolean) =>
    run(ai ? 'outline-ai' : 'outline', async () => {
      const r = await call(base + (ai ? '/outline/generate' : '/outline/draft'), 'POST', {
        parentVersion: outline?.version ?? null,
      });
      if (r.status !== 200 && r.status !== 201) return message(r.body);
      setNotice(ai ? 'Outline written by the AI.' : 'Outline drafted from the facts.');
      return null;
    });

  const writeScript = () =>
    run('script', async () => {
      const r = await call(base + '/script/generate', 'POST', { parentVersion: scriptVersion });
      if (r.status !== 201) return message(r.body);
      // 139 (DEC-179): scenes well below their word budget are written again, fuller, from the
      // same facts — one short request per scene, so no request runs into a proxy time limit.
      let s = await call(base + '/script');
      let latest = (s.body?.latest as { version: number } | null)?.version;
      const short = (s.body?.short as { sectionId: string }[] | undefined) ?? [];
      let expanded = 0;
      for (const [i, x] of short.entries()) {
        if (!latest) break;
        setNotice(`Script draft written; expanding short scene ${i + 1} of ${short.length}…`);
        const e = await call(base + '/script/sections/' + x.sectionId + '/regenerate', 'POST', {
          parentVersion: latest,
          mode: 'expand',
        });
        if (e.status !== 201) break;
        latest = (e.body?.version as { version: number } | undefined)?.version ?? latest;
        expanded++;
      }
      if (expanded) {
        s = await call(base + '/script');
        latest = (s.body?.latest as { version: number } | null)?.version;
      }
      // Visual intents (116) are filled in without a model and without cost.
      if (latest) await call(base + '/script/visual-intents', 'POST', { parentVersion: latest });
      const check = r.body?.check as { ok?: boolean; sectionsToRevise?: string[] } | undefined;
      setNotice(
        check?.ok === false
          ? `Script draft written; ${check.sectionsToRevise?.length ?? 0} scene(s) are marked for revision below.`
          : `Script draft written${expanded ? `; ${expanded} short scene(s) expanded` : ''}. Check and approve the scenes below.`,
      );
      onChanged();
      return null;
    });

  if (!loaded)
    return (
      <section className="panel-card script-draft" aria-labelledby="script-draft-title">
        <h3 id="script-draft-title">Outline and draft</h3>
        <p className="muted loading" role="status">
          Loading…
        </p>
      </section>
    );

  const ok = !!outline && outline.checkOk && !!outline.check?.ok;
  return (
    <section
      className="panel-card script-draft"
      aria-labelledby="script-draft-title"
      data-script-draft
      data-outline-version={outline?.version}
      data-outline-ok={outline ? String(ok) : undefined}
    >
      <h3 id="script-draft-title">Outline and draft</h3>
      <p className="muted">
        The outline plans the film from the facts handed over in step 3; the AI then writes the
        narration only from those facts. Each AI step costs a few cents (Gemini).
      </p>
      {outline ? (
        <>
          <p>
            <strong>Outline version {outline.version}</strong> ({outline.origin}, snapshot{' '}
            {outline.snapshotVersion}): {outline.outline.title}
          </p>
          <ol className="script-draft-chapters">
            {outline.outline.chapters.map((c) => (
              <li key={c.id}>
                <strong>{SECTION_LABEL[c.section] ?? c.section}:</strong> {c.title}
                {c.thesis ? <span className="muted"> — {c.thesis}</span> : null}
              </li>
            ))}
          </ol>
          {outline.check && !outline.check.ok ? (
            <ul className="handoff-issues" aria-label="Outline check" data-outline-issues>
              {outline.check.issues.map((i, n) => (
                <li key={n} data-level="error">
                  <strong>Problem:</strong> {i.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="source-ok">Outline check passed.</p>
          )}
          {outline.check?.warnings.length ? (
            <ul className="handoff-issues" aria-label="Outline notes">
              {outline.check.warnings.map((w, n) => (
                <li key={n} data-level="warning">
                  <strong>Note:</strong> {w.message}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="muted" data-outline-empty>
          No outline yet.
        </p>
      )}
      {!readonly ? (
        <div className="script-actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={!!busy}
            onClick={() => void makeOutline(false)}
            data-outline-draft
          >
            {busy === 'outline' ? 'Drafting…' : 'Draft outline from the facts (free)'}
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={!!busy}
            onClick={() => void makeOutline(true)}
            data-outline-generate
          >
            {busy === 'outline-ai' ? 'Writing…' : 'Write outline with AI'}
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={!!busy || !ok}
            onClick={() => void writeScript()}
            data-script-generate
          >
            {busy === 'script'
              ? 'Writing the script…'
              : scriptVersion
                ? 'Rewrite script with AI'
                : 'Write script with AI'}
          </button>
        </div>
      ) : null}
      {!ok && outline ? (
        <p className="muted">The script can be written once the outline check passes.</p>
      ) : null}
      <p className="muted" role="status" aria-live="polite" data-script-draft-notice>
        {notice}
      </p>
      {error ? (
        <p role="alert" className="form-error" data-script-draft-error>
          {error}
        </p>
      ) : null}
    </section>
  );
}
