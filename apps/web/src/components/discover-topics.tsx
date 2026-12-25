'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  COMPARE_MAX,
  compareTopics,
  sourceFamilies,
  trafficLight,
} from '@bluedotatlas/core/discover';
import type { Scorecard } from '@bluedotatlas/core/scorecard';
import { TOPIC_CATEGORIES, topicCategories, type TopicCategory } from '@bluedotatlas/core/taxonomy';
import { UiState } from './ui-state';
import { FactExtraction } from './fact-extraction';

/**
 * Roadmap 094: studio step 3 – Discover Topics. Topic cards with title, summary, categories,
 * source families, suitability and a traffic light; filters, details, a side-by-side
 * comparison of up to three topics and a binding "Select Topic" for the project.
 */
type Topic = {
  id: string;
  key: string;
  label: string;
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  itemCount: number;
  independentOrigins: number;
  independence: { origins: { canonicalId: string; originator: string | null }[] };
  taxonomy: {
    primaryCategory: TopicCategory | null;
    categories: { id: TopicCategory }[];
    places: { id: string; label: string }[];
  };
  scorecard: Scorecard;
  members: {
    newsItemId: string;
    title: string;
    originalUrl: string;
    sourceName: string;
    publishedAt: string | null;
  }[];
};
type Snapshots = {
  latest: { version: number; reason: string; contentHash: string; createdAt: string } | null;
  versions: { version: number }[];
  updates: { changed: boolean; changes: { kind: string; text: string }[] } | null;
  locked: boolean;
};
type ProjectTopic = {
  topicKey: string | null;
  label: string | null;
  selectedAt: string | null;
  topic: Topic | null;
  missing: boolean;
  locked: boolean;
};

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '–';

function summary(t: Topic) {
  const lead = t.members[0]?.title;
  return (
    `${t.itemCount} ${t.itemCount === 1 ? 'report' : 'reports'} from ${t.independentOrigins} ` +
    `independent ${t.independentOrigins === 1 ? 'origin' : 'origins'}, latest ${day(t.lastPublishedAt)}` +
    (lead ? `. Lead report: “${lead}”` : '')
  );
}

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
  const body = (await response.json().catch(() => null)) as unknown;
  return { status: response.status, body };
}

const PAGE = 12;

export function DiscoverTopics({
  projectId,
  readonly,
  onSnapshotChange,
}: {
  projectId: string;
  readonly: boolean;
  /** Roadmap 133: called with the latest snapshot hash so the handoff panel can refresh. */
  onSnapshotChange?: (hash: string | null) => void;
}) {
  const [topics, setTopics] = useState<Topic[] | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const [category, setCategory] = useState<'all' | TopicCategory>('all');
  const [sort, setSort] = useState<'score' | 'recent'>('score');
  const [open, setOpen] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [selection, setSelection] = useState<ProjectTopic | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [snapshots, setSnapshots] = useState<Snapshots | null>(null);

  const load = useCallback(async () => {
    setFailed(null);
    const query = new URLSearchParams({ sort, limit: '50' });
    if (category !== 'all') query.set('category', category);
    const [list, chosen] = await Promise.all([
      api('/api/v1/topic-clusters?' + query.toString()),
      api('/api/v1/projects/' + projectId + '/topic'),
    ]);
    if (list.status !== 200) return setFailed(list.status);
    setTopics((list.body as { clusters: Topic[] }).clusters);
    if (chosen.status === 200) setSelection(chosen.body as ProjectTopic);
  }, [category, sort, projectId]);

  // Roadmap 095: the frozen snapshot of the selected topic and what changed since.
  const loadSnapshots = useCallback(async () => {
    const res = await api('/api/v1/projects/' + projectId + '/topic/snapshots');
    setSnapshots(res.status === 200 ? (res.body as Snapshots) : null);
  }, [projectId]);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots, selection?.topicKey]);

  const latestHash = snapshots?.latest?.contentHash ?? null;
  useEffect(() => {
    onSnapshotChange?.(latestHash);
  }, [onSnapshotChange, latestHash, selection?.topicKey]);

  async function acceptUpdates() {
    setBusy(true);
    setNotice('');
    const res = await api('/api/v1/projects/' + projectId + '/topic/snapshots', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    setBusy(false);
    if (res.status === 201 || res.status === 200) {
      const next = res.body as Snapshots;
      setSnapshots(next);
      setNotice(
        res.status === 201
          ? 'Updates accepted as snapshot version ' + next.latest?.version + '.'
          : 'Nothing new to accept.',
      );
    } else if (res.status === 409) {
      setNotice('The snapshot cannot be updated now: ' + lockReason);
    } else {
      setNotice('The updates could not be accepted. The snapshot is unchanged.');
    }
  }

  useEffect(() => {
    setShown(PAGE);
    void load();
  }, [load]);

  const locked = readonly || !!selection?.locked;
  const lockReason = readonly
    ? 'This project is read-only in its current status.'
    : 'The topic is binding while the project is in review, approved or archived.';

  async function choose(topicKey: string | null) {
    setBusy(true);
    setNotice('');
    const res = await api('/api/v1/projects/' + projectId + '/topic', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topicKey }),
    });
    setBusy(false);
    if (res.status === 200) {
      const next = res.body as ProjectTopic;
      setSelection(next);
      setNotice(
        topicKey ? 'Topic selected for this project: ' + next.label : 'Topic selection cleared.',
      );
    } else if (res.status === 409) {
      setNotice(lockReason);
    } else if (res.status === 404) {
      setNotice('This topic no longer exists. Reload the list.');
    } else {
      setNotice('The topic could not be saved. Nothing was changed.');
    }
  }

  const toggleCompare = (key: string) =>
    setCompare((current) =>
      current.includes(key)
        ? current.filter((k) => k !== key)
        : current.length < COMPARE_MAX
          ? [...current, key]
          : current,
    );
  const compared = (topics ?? []).filter((t) => compare.includes(t.key));
  const table =
    compared.length >= 2
      ? compareTopics(compared.map((t) => ({ ...t, originators: sourceFamilies(t) })))
      : null;

  return (
    <section className="panel-card discover" aria-labelledby="discover-title">
      <div className="source-register-head">
        <div>
          <h3 id="discover-title">Topic suggestions</h3>
          <p className="muted">
            Topics are grouped from the news sources of step 2. Suitability and the traffic light
            are editorial aids, not a measure of truth.
          </p>
        </div>
      </div>

      <div
        className="discover-selection"
        role="status"
        data-selected-topic={selection?.topicKey ?? ''}
      >
        {selection?.topicKey ? (
          <p>
            <strong>Selected topic:</strong> {selection.label}
            {selection.selectedAt ? ' (since ' + day(selection.selectedAt) + ')' : ''}
            {selection.missing
              ? ' — this topic no longer exists in the current news; choose again.'
              : ''}
            {selection.topic ? (
              <>
                {' · '}
                <a href={`/admin/topics/${selection.topic.id}/brief`}>Research brief</a>
              </>
            ) : null}
          </p>
        ) : (
          <p>No topic selected for this project yet.</p>
        )}
        {selection?.topicKey && !locked ? (
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => void choose(null)}
          >
            Clear selection
          </button>
        ) : null}
        {notice ? <p className="source-message">{notice}</p> : null}
      </div>
      {selection?.topicKey && !locked ? (
        <FactExtraction
          topicId={selection.topicKey}
          projectId={projectId}
          onDone={() => void loadSnapshots()}
        />
      ) : null}
      {selection?.topicKey && snapshots?.latest ? (
        <div className="discover-snapshot" data-snapshot-version={snapshots.latest.version}>
          <p>
            <strong>Snapshot v{snapshots.latest.version}</strong> frozen{' '}
            {day(snapshots.latest.createdAt)} ({snapshots.versions.length}{' '}
            {snapshots.versions.length === 1 ? 'version' : 'versions'}). Scripts use this frozen
            state; later news never change it.{' '}
            <a href={`/api/v1/projects/${projectId}/topic/snapshots/${snapshots.latest.version}`}>
              Snapshot JSON
            </a>
          </p>
          {snapshots.updates?.changed ? (
            <>
              <p role="note" data-snapshot-changes={snapshots.updates.changes.length}>
                <strong>
                  {snapshots.updates.changes.length}{' '}
                  {snapshots.updates.changes.length === 1 ? 'change' : 'changes'} in the news since
                  this snapshot:
                </strong>
              </p>
              <ul>
                {snapshots.updates.changes.map((c, i) => (
                  <li key={i} data-change={c.kind}>
                    {c.text}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="button button-primary"
                disabled={locked || busy}
                aria-describedby={locked ? 'discover-lock-reason' : undefined}
                onClick={() => void acceptUpdates()}
              >
                Accept updates as snapshot v{snapshots.latest.version + 1}
              </button>
            </>
          ) : (
            <p className="muted">No changes in the news since this snapshot.</p>
          )}
        </div>
      ) : null}

      <div className="discover-filters">
        <div className="source-filter">
          <label htmlFor="discover-category">Category</label>
          <select
            id="discover-category"
            value={category}
            onChange={(e) => setCategory(e.target.value as 'all' | TopicCategory)}
          >
            <option value="all">All categories</option>
            {topicCategories.map((c) => (
              <option key={c} value={c}>
                {TOPIC_CATEGORIES[c].label}
              </option>
            ))}
          </select>
        </div>
        <div className="source-filter">
          <label htmlFor="discover-sort">Sort by</label>
          <select
            id="discover-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as 'score' | 'recent')}
          >
            <option value="score">Suitability</option>
            <option value="recent">Most recent</option>
          </select>
        </div>
      </div>

      {failed !== null ? (
        <UiState
          kind="service_unavailable"
          override={{
            title: 'Topics cannot be loaded right now',
            body: 'The topic list is unavailable. Your project is unchanged.',
          }}
          actions={{ retry: { onClick: () => void load() } }}
        />
      ) : topics === null ? (
        <p className="muted loading" role="status">
          Loading topics…
        </p>
      ) : topics.length === 0 ? (
        <UiState
          kind="no_results"
          override={{
            title: 'No topics found',
            body:
              category === 'all'
                ? 'No news items have been grouped into topics yet. Check the sources in step 2.'
                : 'No topic in this category. Choose another category.',
          }}
          actions={
            category === 'all' ? {} : { clear_filters: { onClick: () => setCategory('all') } }
          }
        />
      ) : (
        <>
          <p className="source-summary" role="status">
            {topics.length} {topics.length === 1 ? 'topic' : 'topics'}
            {topics.length > shown ? ' (showing ' + shown + ')' : ''} · {compare.length} of{' '}
            {COMPARE_MAX} marked for comparison
          </p>
          <ul className="source-list discover-list">
            {topics.slice(0, shown).map((t) => {
              const light = trafficLight(t.scorecard);
              const families = sourceFamilies(t);
              const selected = selection?.topicKey === t.key;
              const headingId = 'topic-' + t.id;
              const detailId = 'topic-detail-' + t.id;
              return (
                <li
                  key={t.key}
                  className="source-card panel-card topic-card"
                  aria-labelledby={headingId}
                  data-topic-key={t.key}
                  data-selected={selected}
                >
                  <div className="source-card-head">
                    <h4 id={headingId}>{t.label}</h4>
                    <span
                      className={'traffic-light traffic-' + light.light}
                      data-light={light.light}
                    >
                      {light.label}
                    </span>
                    <span className="source-badge">Suitability {t.scorecard.overall}</span>
                  </div>
                  <p>{summary(t)}</p>
                  <dl className="source-facts">
                    <dt>Categories</dt>
                    <dd>
                      {t.taxonomy.categories.map((c) => TOPIC_CATEGORIES[c.id].label).join(', ') ||
                        'none'}
                    </dd>
                    <dt>Place</dt>
                    <dd>{t.taxonomy.places.map((p) => p.label).join(', ') || 'not located'}</dd>
                    <dt>Source families</dt>
                    <dd>{families.join(', ') || 'none identified'}</dd>
                    <dt>Traffic light</dt>
                    <dd>{light.reasons.join('; ')}</dd>
                  </dl>
                  <div className="source-actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      aria-expanded={open === t.key}
                      aria-controls={detailId}
                      onClick={() => setOpen(open === t.key ? null : t.key)}
                    >
                      {open === t.key ? 'Hide details' : 'Open details'}
                    </button>
                    <label className="source-checkbox">
                      <input
                        type="checkbox"
                        checked={compare.includes(t.key)}
                        disabled={!compare.includes(t.key) && compare.length >= COMPARE_MAX}
                        onChange={() => toggleCompare(t.key)}
                      />{' '}
                      Compare
                    </label>
                    {selected ? (
                      <strong className="topic-selected">Selected for this project</strong>
                    ) : (
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={locked || busy}
                        title={locked ? lockReason : undefined}
                        aria-describedby={locked ? 'discover-lock-reason' : undefined}
                        onClick={() => void choose(t.key)}
                      >
                        Select Topic
                        <span className="visually-hidden">: {t.label}</span>
                      </button>
                    )}
                  </div>
                  {open === t.key ? (
                    <div id={detailId} className="topic-detail">
                      <h5>Suitability in detail</h5>
                      <ul>
                        {t.scorecard.criteria.map((c) => (
                          <li key={c.id}>
                            <strong>
                              {c.label} {c.value}
                            </strong>
                            : {c.reasons.join('; ')}
                          </li>
                        ))}
                      </ul>
                      {t.scorecard.warnings.length ? (
                        <>
                          <h5>Warnings</h5>
                          <ul>
                            {t.scorecard.warnings.map((w) => (
                              <li key={w.code}>
                                {w.severity}: {w.message}
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : null}
                      <h5>Reports ({t.members.length})</h5>
                      <ul>
                        {t.members.slice(0, 10).map((m) => (
                          <li key={m.newsItemId}>
                            <a href={m.originalUrl} rel="noopener noreferrer">
                              {m.title}
                            </a>{' '}
                            ({m.sourceName}, {day(m.publishedAt)})
                          </li>
                        ))}
                      </ul>
                      <p className="muted">{t.scorecard.disclaimer}</p>
                      <a href={`/admin/topics/${t.id}/brief`}>Open research brief</a>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {topics.length > shown ? (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setShown(shown + PAGE)}
            >
              Show more topics ({topics.length - shown} more)
            </button>
          ) : null}
          {locked ? (
            <p id="discover-lock-reason" className="muted">
              {lockReason}
            </p>
          ) : null}
          {table ? (
            <div
              className="health-runs-wrap"
              role="region"
              aria-label="Topic comparison"
              tabIndex={0}
            >
              <table className="health-runs topic-compare">
                <caption>Comparison of {compared.length} topics</caption>
                <thead>
                  <tr>
                    <th scope="col">Criterion</th>
                    {compared.map((t) => (
                      <th scope="col" key={t.key}>
                        {t.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((r) => (
                    <tr key={r.label}>
                      <th scope="row">{r.label}</th>
                      {r.values.map((v, i) => (
                        <td key={i} data-best={r.best.includes(i) || undefined}>
                          {v}
                          {r.best.includes(i) ? (
                            <span className="visually-hidden"> (highest)</span>
                          ) : null}
                          {r.best.includes(i) ? ' ▲' : ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : compare.length === 1 ? (
            <p className="muted">Mark one more topic to compare.</p>
          ) : null}
        </>
      )}
    </section>
  );
}
