import Link from 'next/link';
import type { SourceHealthState } from '@bluedotatlas/core/sources';
import { BrandMark } from './brand-mark';
import { UiState } from './ui-state';
import { changedLabel } from '../lib/dashboard-068';
import type { SourceHealthItem, SourceHealthSummary } from '../lib/sources-health-084';

/** Roadmap 084: /admin/sources – health of every news source, failures shown prominently. */
const stateLabel: Record<SourceHealthState, string> = {
  ok: 'Healthy',
  failing: 'Failing',
  overdue: 'Overdue',
  never: 'Not fetched yet',
  inactive: 'Inactive',
};

const errorText: Record<string, string> = {
  timeout: 'the publisher did not answer in time',
  network_error: 'the publisher could not be reached',
  rate_limited: 'the publisher asked us to slow down (rate limit)',
  http_error: 'the publisher answered with an error',
  parse_error: 'the feed is not valid XML',
  not_a_feed: 'the address does not deliver a feed',
  unsupported_content: 'the address answers with another content type',
  too_large: 'the feed is larger than the 5 MB limit',
  too_many_entries: 'the feed has more than 500 entries',
  entity_declaration: 'the feed declares XML entities (refused)',
  redirect_loop: 'the address redirects in a loop',
  redirect_refused: 'the address redirects somewhere it must not go',
  url_refused: 'the address or a redirect target is not allowed',
  private_address: 'the address points to a private network (blocked)',
  no_ingest_adapter: 'API sources are not imported yet (no adapter)',
  internal_error: 'an internal error occurred during the fetch',
};

const when = (iso: string | null) => (iso ? changedLabel(new Date(iso)) : 'Never');

function nextLabel(item: SourceHealthItem) {
  if (!item.active) return 'Not scheduled (inactive)';
  if (!item.nextFetchAt) return 'Due now';
  return when(item.nextFetchAt);
}

function SourceRow({ item }: { item: SourceHealthItem }) {
  const last = item.runs[0];
  const headingId = 'health-' + item.id;
  return (
    <li className="health-card panel-card" data-health={item.state} aria-labelledby={headingId}>
      <div className="source-card-head">
        <h2 id={headingId}>{item.name}</h2>
        <span className="source-badge">{item.kind === 'rss' ? 'RSS' : 'API'}</span>
        <span className={'health-state health-state-' + item.state}>{stateLabel[item.state]}</span>
      </div>
      {item.state === 'failing' ? (
        <p className="health-problem" role="note">
          <strong>
            {item.failureCount} failed {item.failureCount === 1 ? 'attempt' : 'attempts'} in a row:
          </strong>{' '}
          {errorText[item.lastErrorCode ?? ''] ?? 'the fetch failed'} (
          <code>{item.lastErrorCode ?? 'unknown'}</code>). The source backs off; other sources
          continue.
        </p>
      ) : null}
      {item.state === 'overdue' ? (
        <p className="health-problem" role="note">
          <strong>No successful fetch for more than three intervals.</strong> Check that the
          ingestion worker is running.
        </p>
      ) : null}
      {item.active && item.formatChange ? (
        <p className="health-problem" role="note" data-format-change="true">
          <strong>Feed format changed</strong> from {item.formatChange.from} to{' '}
          {item.formatChange.to}. Check that entries still look right.
        </p>
      ) : null}
      <dl className="source-facts">
        <dt>Last successful fetch</dt>
        <dd>{when(item.lastSuccessAt)}</dd>
        <dt>Last attempt</dt>
        <dd>
          {when(item.lastAttemptAt)}
          {last ? ' · ' + last.durationMs + ' ms' : ''}
        </dd>
        <dt>Error code</dt>
        <dd data-error-code={item.lastErrorCode ?? ''}>
          {item.lastErrorCode ? <code>{item.lastErrorCode}</code> : 'None'}
        </dd>
        <dt>Next check</dt>
        <dd>{nextLabel(item)}</dd>
        <dt>Stored entries</dt>
        <dd>{item.entries}</dd>
      </dl>
      {item.runs.length ? (
        <div
          className="health-runs-wrap"
          role="region"
          aria-label={'Latest fetches of ' + item.name}
          tabIndex={0}
        >
          <table className="health-runs">
            <caption>Latest fetches of {item.name}</caption>
            <thead>
              <tr>
                <th scope="col">Started</th>
                <th scope="col">Result</th>
                <th scope="col">Duration</th>
                <th scope="col">Entries (new)</th>
                <th scope="col">Format</th>
              </tr>
            </thead>
            <tbody>
              {item.runs.map((run) => (
                <tr key={run.id} data-outcome={run.outcome}>
                  <td>{when(run.startedAt)}</td>
                  <td>
                    {run.outcome}
                    {run.errorCode ? ' · ' + run.errorCode : ''}
                    {run.httpStatus ? ' · HTTP ' + run.httpStatus : ''}
                  </td>
                  <td>{run.durationMs} ms</td>
                  <td>
                    {run.entriesTotal} ({run.entriesNew})
                  </td>
                  <td>{run.feedFormat ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">No fetch recorded yet.</p>
      )}
    </li>
  );
}

export function SourceHealthView({
  health,
  unavailable = false,
}: {
  health?: SourceHealthSummary;
  unavailable?: boolean;
}) {
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin studio</span>
        </div>
      </header>
      <main className="container admin-view health-view">
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">News sources</p>
            <h1>Source health</h1>
          </div>
          <nav className="dashboard-nav" aria-label="Studio navigation">
            <Link href="/admin">Dashboard</Link>
          </nav>
        </div>
        {unavailable || !health ? (
          <UiState
            kind="service_unavailable"
            override={{
              title: 'Source health cannot be loaded right now',
              body: 'The fetch log is unavailable. This is not a sign that sources are healthy.',
            }}
            actions={{ retry: { href: '/admin/sources' }, go_dashboard: { href: '/admin' } }}
          />
        ) : health.items.length === 0 ? (
          <UiState
            kind="empty"
            override={{
              title: 'No sources yet',
              body: 'Add sources in studio step 2 (News Sources) of any video.',
            }}
            actions={{ go_dashboard: { href: '/admin' } }}
          />
        ) : (
          <>
            {health.attention > 0 ? (
              <p className="source-alert" role="alert" data-source-alert="attention">
                <strong>
                  {health.attention} {health.attention === 1 ? 'source needs' : 'sources need'}{' '}
                  attention.
                </strong>{' '}
                Failing sources back off automatically and do not stop the others.
              </p>
            ) : (
              <p className="source-ok" role="status">
                No source needs attention.
              </p>
            )}
            <p className="health-summary muted">
              {health.items.length} sources · {health.counts.ok} healthy · {health.counts.failing}{' '}
              failing · {health.counts.overdue} overdue · {health.counts.never} not fetched yet ·{' '}
              {health.counts.inactive} inactive
            </p>
            <ul className="health-list">
              {health.items.map((item) => (
                <SourceRow key={item.id} item={item} />
              ))}
            </ul>
          </>
        )}
      </main>
    </>
  );
}
