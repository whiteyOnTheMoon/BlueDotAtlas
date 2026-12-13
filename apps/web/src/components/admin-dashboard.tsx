import Link from 'next/link';
import type { DashboardCard } from '@bluedotatlas/db/api';
import { BrandMark } from './brand-mark';
import { CreateVideoForm } from './create-video-form';
import { UiState } from './ui-state';
import { changedLabel } from '../lib/dashboard-068';

/** Roadmap 068: /admin dashboard with project cards and a prominent "+ Create New Video". */
export type SourceAlert = { attention: number; failing: number; overdue: number } | 'unavailable';

export function AdminDashboard({
  cards,
  unavailable = false,
  sources = null,
}: {
  cards: DashboardCard[];
  unavailable?: boolean;
  /** Roadmap 084: failing sources are shown here, never hidden. */
  sources?: SourceAlert | null;
}) {
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <BrandMark />
          <span className="studio-tag">Admin studio</span>
        </div>
      </header>
      <main className="container admin-view dashboard-view">
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">Production workspace</p>
            <h1>Dashboard</h1>
          </div>
          <nav className="dashboard-nav" aria-label="Studio navigation">
            <Link href="/admin/projects">All projects</Link>
            <Link href="/admin/sources">Source health</Link>
            <Link href="/admin/media">Media search</Link>
            <form method="post" action="/api/auth/logout" className="signout-form">
              <button className="button button-secondary" type="submit">
                Sign out
              </button>
            </form>
          </nav>
        </div>

        {sources === 'unavailable' ? (
          <p className="source-alert" role="alert" data-source-alert="unavailable">
            <strong>Source health is unknown:</strong> the fetch log cannot be read right now.{' '}
            <Link href="/admin/sources">Open source health</Link>
          </p>
        ) : sources && sources.attention > 0 ? (
          <p className="source-alert" role="alert" data-source-alert="attention">
            <strong>
              {sources.attention} {sources.attention === 1 ? 'source needs' : 'sources need'}{' '}
              attention:
            </strong>{' '}
            {sources.failing} failing, {sources.overdue} overdue.{' '}
            <Link href="/admin/sources">Open source health</Link>
          </p>
        ) : null}

        <section className="panel-card dashboard-create" aria-labelledby="dashboard-create-heading">
          <div>
            <h2 id="dashboard-create-heading">Start a new video</h2>
            <p className="muted">
              Creates a private draft. Nothing is rendered or sent to a provider.
            </p>
          </div>
          <CreateVideoForm />
        </section>

        <section aria-labelledby="dashboard-projects-heading">
          <h2 id="dashboard-projects-heading" className="dashboard-section-title">
            Projects <span className="muted">· {cards.length} active</span>
          </h2>
          {unavailable ? (
            <UiState
              kind="service_unavailable"
              override={{ title: 'Projects cannot be loaded right now' }}
              actions={{ retry: { href: '/admin' }, go_dashboard: undefined }}
            />
          ) : cards.length === 0 ? (
            <UiState
              kind="empty"
              override={{
                title: 'No projects yet',
                body: 'Start your first video above. Archived projects are listed under All projects.',
              }}
              actions={{ create: { href: '#dashboard-new-title', label: 'Start a new video' } }}
            />
          ) : (
            <ul className="dashboard-grid">
              {cards.map((card) => (
                <li key={card.id} className="dashboard-card" data-project-id={card.id}>
                  <div className="dashboard-card-head">
                    <h3>
                      <Link href={card.links.open}>{card.title}</Link>
                    </h3>
                    <span className="project-status">{card.statusLabel}</span>
                  </div>
                  <p className="dashboard-topic">
                    {card.topic ?? <span className="muted">No topic yet</span>}
                  </p>
                  <dl className="dashboard-facts">
                    <div>
                      <dt>Last changed</dt>
                      <dd>
                        <time dateTime={card.lastChangedAt.toISOString()}>
                          {changedLabel(card.lastChangedAt)}
                        </time>
                      </dd>
                    </div>
                    <div>
                      <dt>Render tempo</dt>
                      <dd data-render-state={card.renderTempo.state}>{card.renderTempo.label}</dd>
                    </div>
                    <div>
                      <dt>Approval</dt>
                      <dd data-approval={card.approvalLevel}>{card.approvalLabel}</dd>
                    </div>
                  </dl>
                  <div className="dashboard-actions" aria-label={`Quick access for ${card.title}`}>
                    <Link className="button button-secondary" href={card.links.open}>
                      Open
                    </Link>
                    <Link className="button button-secondary" href={card.links.studio}>
                      Studio
                    </Link>
                    {card.links.video ? (
                      <Link className="button button-secondary" href={card.links.video}>
                        Video
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
