import Link from 'next/link';
import type { ResearchBrief } from '@bluedotatlas/core/research-brief';
import { BrandMark } from './brand-mark';
import { FactExtraction } from './fact-extraction';
import { UiState } from './ui-state';

/** Roadmap 093: human-readable research brief of a topic (the JSON feeds Script Studio). */
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

function Brief({ brief, id }: { brief: ResearchBrief; id: string }) {
  const api = `/api/v1/topic-clusters/${id}/brief`;
  return (
    <article className="brief" aria-labelledby="brief-title">
      <div className="dashboard-heading">
        <div>
          <p className="eyebrow">Research brief · {brief.schema}</p>
          <h1 id="brief-title">{brief.topic.title}</h1>
          <p className="muted">
            {[brief.topic.categoryLabel, brief.topic.places[0]].filter(Boolean).join(' · ')}
            {' · '}score {brief.topic.score} ({brief.topic.recommendation})
          </p>
        </div>
        <nav className="dashboard-nav" aria-label="Brief navigation">
          <Link href="/admin">Dashboard</Link>
          <a href={api}>JSON</a>
          <a href={api + '?format=markdown'}>Markdown</a>
        </nav>
      </div>
      {brief.readiness.ready ? (
        <p className="source-ok" role="status" data-brief-ready="true">
          Ready for Script Studio.
        </p>
      ) : (
        <p className="source-alert" role="alert" data-brief-ready="false">
          <strong>Not ready:</strong> {brief.readiness.issues.join('; ')}.
        </p>
      )}
      <FactExtraction topicId={id} refreshPage />

      <section aria-labelledby="brief-situation">
        <h2 id="brief-situation">Situation</h2>
        <p>{brief.situation}</p>
      </section>

      <section aria-labelledby="brief-chronology">
        <h2 id="brief-chronology">Chronology</h2>
        <ol className="brief-list">
          {brief.chronology.map((e, i) => (
            <li key={i} data-kind={e.kind}>
              <time dateTime={e.at}>{day(e.at)}</time> —{' '}
              {e.kind === 'observation' ? <strong>Observed: </strong> : null}
              {e.url ? (
                <a href={e.url} rel="noopener noreferrer">
                  {e.text}
                </a>
              ) : (
                e.text
              )}
              {e.source ? ` (${e.source})` : ''}
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="brief-facts">
        <h2 id="brief-facts">Key facts ({brief.facts.length})</h2>
        <ol className="brief-list" data-brief-facts={brief.facts.length}>
          {brief.facts.map((f) => (
            <li key={f.claimId} data-verdict={f.verdict}>
              <p>
                {f.statement}
                {f.figure ? (
                  <>
                    {' '}
                    <strong>{f.figure}</strong>
                  </>
                ) : null}{' '}
                <span className={'brief-verdict brief-verdict-' + f.verdict}>
                  {f.verdict === 'confirmed' ? 'Confirmed' : 'Qualified'}
                </span>
              </p>
              <p className="muted">{f.when}</p>
              <ul>
                {f.sources.map((s) => (
                  <li key={s.url}>
                    {s.kind}:{' '}
                    <a href={s.url} rel="noopener noreferrer">
                      {s.publisher}
                    </a>
                    , {s.locator}
                  </li>
                ))}
                {f.caveats.map((c, i) => (
                  <li key={'c' + i}>Caveat: {c}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="brief-open">
        <h2 id="brief-open">Open questions</h2>
        {brief.uncertainties.length ? (
          <ul className="brief-list">
            {brief.uncertainties.map((u, i) => (
              <li key={i}>{u.text}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">None recorded.</p>
        )}
      </section>

      {brief.notUsed.length ? (
        <section aria-labelledby="brief-blocked">
          <h2 id="brief-blocked">Not used (blocked)</h2>
          <ul className="brief-list" data-brief-blocked={brief.notUsed.length}>
            {brief.notUsed.map((n) => (
              <li key={n.claimId}>
                “{n.statement}” — {n.reasons.join('; ')}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="brief-sources">
        <h2 id="brief-sources">Sources</h2>
        <ul className="brief-list">
          {brief.sources.map((s) => (
            <li key={s.url}>
              {s.kind}:{' '}
              <a href={s.url} rel="noopener noreferrer">
                {s.publisher}
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="brief-visuals">
        <h2 id="brief-visuals">Visual ideas</h2>
        <ul className="brief-list">
          {brief.visualIdeas.map((v, i) => (
            <li key={i}>
              <strong>{v.type}:</strong> {v.idea}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="brief-dramaturgy">
        <h2 id="brief-dramaturgy">Possible dramaturgy</h2>
        <ol className="brief-list">
          {brief.dramaturgy.map((d) => (
            <li key={d.beat}>
              <strong>{d.beat}:</strong> {d.text}
            </li>
          ))}
        </ol>
      </section>

      {brief.dataStand.length ? (
        <section aria-labelledby="brief-stand">
          <h2 id="brief-stand">Data as of</h2>
          <ul className="brief-list">
            {brief.dataStand.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

export function ResearchBriefView({
  brief,
  id,
}: {
  brief: ResearchBrief | null | { error: 'unavailable' };
  id: string;
}) {
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin studio</span>
        </div>
      </header>
      <main className="container admin-view brief-view">
        {brief === null ? (
          <UiState
            kind="not_found"
            override={{
              title: 'Topic not found',
              body: 'This topic does not exist (any more). Topics are rebuilt from the news items.',
            }}
            actions={{ go_dashboard: { href: '/admin' } }}
          />
        ) : 'error' in brief ? (
          <UiState
            kind="service_unavailable"
            override={{
              title: 'The research brief cannot be loaded right now',
              body: 'Topic and claims are unavailable. Nothing was changed.',
            }}
            actions={{
              retry: { href: `/admin/topics/${id}/brief` },
              go_dashboard: { href: '/admin' },
            }}
          />
        ) : (
          <Brief brief={brief} id={id} />
        )}
      </main>
    </>
  );
}
