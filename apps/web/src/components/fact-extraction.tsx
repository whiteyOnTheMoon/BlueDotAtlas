'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Roadmap 139 (DEC-171): "Extract facts automatically". Reads up to three report pages of the
 * topic, asks the configured LLM for facts with verbatim quotes and keeps only those whose
 * quote and numbers are really on the page. Shows what was created, skipped and rejected.
 */
type Outcome = {
  costEur: number;
  pages: { url: string; publisher: string; status: string; paragraphs: number }[];
  created: { id: string; statement: string; status: string; evidenceKind: string }[];
  duplicates: number;
  rejected: { index: number; reason: string }[];
};

const PAGE_STATUS: Record<string, string> = {
  read: 'read',
  no_text: 'no readable text',
  http_error: 'page error',
  timeout: 'timed out',
  too_large: 'too large',
  unsupported_content: 'not a web page',
  rate_limited: 'site busy',
  private_address: 'address refused',
  url_refused: 'address refused',
  network_error: 'not reachable',
  redirect_loop: 'too many redirects',
  redirect_refused: 'redirect refused',
};

export function FactExtraction({
  topicId,
  projectId,
  onDone,
  refreshPage = false,
}: {
  /** Cluster id or stable key (`c-<uuid>`). */
  topicId: string;
  projectId?: string;
  onDone?: () => void;
  /** Server-rendered pages (research brief): reload their data afterwards. */
  refreshPage?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function run() {
    setBusy(true);
    setError('');
    setOutcome(null);
    const res = await fetch(`/api/v1/topic-clusters/${encodeURIComponent(topicId)}/facts/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(projectId ? { projectId } : {}),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as
      | (Outcome & { error?: { message?: string } })
      | { data?: Outcome; error?: { message?: string } }
      | null;
    setBusy(false);
    if (!res?.ok) {
      setError(body?.error?.message ?? 'The facts could not be extracted. Please try again.');
      return;
    }
    const data = ((body as { data?: Outcome })?.data ?? body) as Outcome;
    setOutcome(data);
    onDone?.();
    if (refreshPage) router.refresh();
  }

  const confirmed = outcome?.created.filter((c) => c.status === 'supported').length ?? 0;
  return (
    <>
      <section
        className="panel-card fact-extraction"
        aria-labelledby="facts-auto-title"
        data-fact-extraction
        data-facts-created={outcome ? outcome.created.length : undefined}
        data-facts-supported={outcome ? confirmed : undefined}
      >
        <h3 id="facts-auto-title">Extract facts automatically</h3>
        <p className="muted">
          Reads up to three report pages of this topic and asks the AI for facts with an exact
          quote. Only facts whose quote and numbers are really on the page are kept. Facts from the
          originating institution&apos;s own site (e.g. NASA, NOAA) count as primary and are
          confirmed; others stay unverified. Costs a few cents (Gemini).
        </p>
        <button
          type="button"
          className="button"
          onClick={() => void run()}
          disabled={busy}
          aria-busy={busy}
          data-extract-facts
        >
          {busy ? 'Reading pages and extracting…' : 'Extract facts'}
        </button>
        {error ? (
          <p role="alert" className="form-error" data-extract-error>
            {error}
          </p>
        ) : null}
        {outcome ? (
          <div role="status" className="fact-extraction-result">
            <p data-extract-summary>
              <strong>
                {outcome.created.length} new fact{outcome.created.length === 1 ? '' : 's'}
              </strong>{' '}
              ({confirmed} confirmed by a primary source, {outcome.created.length - confirmed}{' '}
              unverified)
              {outcome.duplicates ? ` · ${outcome.duplicates} already known` : ''}
              {outcome.rejected.length
                ? ` · ${outcome.rejected.length} rejected by the checks`
                : ''}
              {` · cost €${outcome.costEur.toFixed(3)}`}
            </p>
            <ul className="fact-extraction-pages" aria-label="Pages read">
              {outcome.pages.map((p) => (
                <li key={p.url} data-page-status={p.status}>
                  {p.publisher}: {PAGE_STATUS[p.status] ?? p.status}
                  {p.paragraphs ? ` (${p.paragraphs} paragraphs)` : ''}
                </li>
              ))}
            </ul>
            {outcome.created.length ? (
              <ul className="fact-extraction-facts" aria-label="New facts">
                {outcome.created.map((c) => (
                  <li key={c.id} data-fact-status={c.status}>
                    {c.statement}{' '}
                    <span className="muted">
                      ({c.status === 'supported' ? 'confirmed' : 'unverified'}, {c.evidenceKind}{' '}
                      source)
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {outcome.rejected.length ? (
              <details>
                <summary>Why proposals were rejected</summary>
                <ul>
                  {outcome.rejected.map((r) => (
                    <li key={r.index}>
                      Proposal {r.index + 1}: {r.reason}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
      </section>
      <BackgroundFacts
        topicId={topicId}
        projectId={projectId}
        onDone={() => {
          onDone?.();
          if (refreshPage) router.refresh();
        }}
      />
    </>
  );
}

type BackgroundOutcome = Omit<Outcome, 'pages'> & {
  suggested: number;
  suggestionFailed: string | null;
  pages: (Outcome['pages'][number] & { origin?: 'own' | 'suggested' | 'curated' })[];
};

const ORIGIN: Record<string, string> = {
  own: 'your page',
  suggested: 'suggested by the AI',
  curated: 'standard page',
};

/**
 * Roadmap 139 (DEC-180): "Collect background knowledge". Reads explainer pages of science
 * institutions (your own, suggested by the AI for this topic, or standard pages for the event
 * type) and keeps general facts with an exact quote. They give the film its explanatory part:
 * what the phenomenon is, how it works, how it is measured and why it matters.
 */
function BackgroundFacts({
  topicId,
  projectId,
  onDone,
}: {
  topicId: string;
  projectId: string | undefined;
  onDone: () => void;
}) {
  const [urls, setUrls] = useState('');
  const [suggest, setSuggest] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<BackgroundOutcome | null>(null);
  const own = urls
    .split(/\s+/)
    .map((u) => u.trim())
    .filter(Boolean);

  async function run() {
    setBusy(true);
    setError('');
    setOutcome(null);
    const res = await fetch(
      `/api/v1/topic-clusters/${encodeURIComponent(topicId)}/facts/background`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(projectId ? { projectId } : {}), urls: own, suggest }),
      },
    ).catch(() => null);
    const body = (await res?.json().catch(() => null)) as {
      data?: BackgroundOutcome;
      error?: { message?: string };
    } | null;
    setBusy(false);
    if (!res?.ok) {
      setError(body?.error?.message ?? 'No background facts could be collected. Please try again.');
      return;
    }
    const data = (body?.data ?? body) as BackgroundOutcome;
    setOutcome(data);
    onDone();
  }

  const confirmed = outcome?.created.filter((c) => c.status === 'supported').length ?? 0;
  return (
    <section
      className="panel-card fact-extraction"
      aria-labelledby="facts-background-title"
      data-background-research
      data-background-created={outcome ? outcome.created.length : undefined}
      data-background-supported={outcome ? confirmed : undefined}
    >
      <h3 id="facts-background-title">Collect background knowledge</h3>
      <p className="muted">
        For the explaining part of the film: reads explainer pages of science institutions (NASA,
        NOAA, USGS …) and keeps general facts — what the phenomenon is, how it works, how it is
        measured, what it causes — each with an exact quote. Facts from institution sites are
        confirmed. Costs a few cents (Gemini).
      </p>
      <label className="field">
        <span>Your own explainer pages (optional, one address per line, up to 5)</span>
        <textarea
          rows={3}
          value={urls}
          onChange={(e) => setUrls(e.target.value)}
          placeholder="https://www.drought.gov/what-is-drought"
          data-background-urls
        />
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={suggest}
          onChange={(e) => setSuggest(e.target.checked)}
          data-background-suggest
        />{' '}
        Let the AI suggest explainer pages for this topic (each page is read and checked)
      </label>
      <button
        type="button"
        className="button"
        onClick={() => void run()}
        disabled={busy || own.length > 5}
        aria-busy={busy}
        data-collect-background
      >
        {busy ? 'Finding and reading pages…' : 'Collect background knowledge'}
      </button>
      {own.length > 5 ? <p className="form-error">At most 5 own pages.</p> : null}
      {error ? (
        <p role="alert" className="form-error" data-background-error>
          {error}
        </p>
      ) : null}
      {outcome ? (
        <div role="status" className="fact-extraction-result">
          <p data-background-summary>
            <strong>
              {outcome.created.length} background fact{outcome.created.length === 1 ? '' : 's'}
            </strong>{' '}
            ({confirmed} confirmed, {outcome.created.length - confirmed} unverified)
            {outcome.duplicates ? ` · ${outcome.duplicates} already known` : ''}
            {outcome.rejected.length ? ` · ${outcome.rejected.length} rejected by the checks` : ''}
            {` · cost €${outcome.costEur.toFixed(3)}`}
          </p>
          {outcome.suggestionFailed ? (
            <p className="muted">
              The AI could not suggest pages this time; standard and your own pages were used.
            </p>
          ) : null}
          <ul className="fact-extraction-pages" aria-label="Background pages">
            {outcome.pages.map((p) => (
              <li key={p.url} data-page-status={p.status} data-page-origin={p.origin}>
                {p.publisher} ({ORIGIN[p.origin ?? ''] ?? 'page'}):{' '}
                {PAGE_STATUS[p.status] ?? p.status}
                {p.paragraphs ? ` (${p.paragraphs} paragraphs)` : ''}
              </li>
            ))}
          </ul>
          {outcome.created.length ? (
            <ul className="fact-extraction-facts" aria-label="New background facts">
              {outcome.created.map((c) => (
                <li key={c.id} data-fact-status={c.status}>
                  {c.statement}{' '}
                  <span className="muted">
                    ({c.status === 'supported' ? 'confirmed' : 'unverified'})
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
