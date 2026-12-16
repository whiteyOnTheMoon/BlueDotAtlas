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
    <section
      className="panel-card fact-extraction"
      aria-labelledby="facts-auto-title"
      data-fact-extraction
      data-facts-created={outcome ? outcome.created.length : undefined}
      data-facts-supported={outcome ? confirmed : undefined}
    >
      <h3 id="facts-auto-title">Extract facts automatically</h3>
      <p className="muted">
        Reads up to three report pages of this topic and asks the AI for facts with an exact quote.
        Only facts whose quote and numbers are really on the page are kept. Facts from the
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
            {outcome.rejected.length ? ` · ${outcome.rejected.length} rejected by the checks` : ''}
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
  );
}
