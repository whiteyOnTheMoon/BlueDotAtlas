'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { SourceDto, SourceFieldError, SourceWarning } from '@bluedotatlas/core/sources';
import { UiState } from './ui-state';

/**
 * Roadmap 076: the shared news source register, shown in studio step 2.
 * Sources are configured once and used by every video; nothing here is per project.
 * The API returns only the NAME of a server-side key, never its value.
 */
type Source = SourceDto & {
  warnings: SourceWarning[];
  builtIn: { adapter: string; name: string; topic: string } | null;
  credential: {
    provider: { adapter: string; name: string } | null;
    configured: boolean;
  } | null;
};
type CredentialTest = {
  status: 'valid' | 'invalid' | 'missing' | 'rate_limited' | 'unreachable' | 'unexpected_response';
  provider: string;
  checkedAt: string;
  durationMs: number;
  httpStatus: number | null;
  quota: { remaining: number; limit: number } | null;
};
const credentialText: Record<CredentialTest['status'], string> = {
  valid: 'Key valid: the provider accepted it.',
  invalid: 'Key invalid: the provider rejected it. Replace the value on the server.',
  missing:
    'Key missing: no value is set on the server for this reference. Nothing was sent to the provider.',
  rate_limited: 'Key accepted but the request quota is used up. Try again later.',
  unreachable: 'The provider could not be reached. The key was not judged.',
  unexpected_response: 'The provider answered unexpectedly. The key was not judged.',
};
type BuiltInOffer = {
  adapter: string;
  name: string;
  topic: string;
  baseUrl: string;
  added: boolean;
};

const topicLabels: Record<string, string> = {
  earth: 'Earth observation',
  ocean: 'Ocean',
  climate: 'Climate',
  weather: 'Weather',
  custom: 'Custom (no topic)',
};
const topicOf = (source: Source) => source.builtIn?.topic ?? 'custom';
type LiveTest = {
  checkedAt: string;
  status: 'ok' | 'not_modified';
  total: number;
  filteredOut: number;
  repairs: string[];
  items: { title: string; url: string; publishedAt: string | null; author: string | null }[];
};

const feedErrorText: Record<string, string> = {
  timeout: 'the publisher did not answer in time',
  network_error: 'the publisher could not be reached',
  rate_limited: 'the publisher asked us to slow down (rate limit)',
  http_error: 'the publisher answered with an error',
  parse_error: 'the feed is not valid XML',
  not_a_feed: 'the address does not deliver a feed',
  unsupported_content: 'the address does not deliver a feed (it answers with another content type)',
  too_large: 'the feed is larger than the 5 MB limit',
  redirect_loop: 'the address redirects in a loop',
  redirect_refused: 'the address redirects somewhere it must not go',
  url_refused: 'the address or a redirect target is not allowed',
  private_address: 'the address or a redirect target points to a private network (blocked)',
};
type LoadError = 'session_expired' | 'service_unavailable' | null;

type Draft = {
  name: string;
  kind: 'rss' | 'api';
  baseUrl: string;
  apiKeyRef: string;
  fetchIntervalMinutes: string;
  usageTerms: string;
  active: boolean;
};
const emptyDraft: Draft = {
  name: '',
  kind: 'rss',
  baseUrl: 'https://',
  apiKeyRef: '',
  fetchIntervalMinutes: '360',
  usageTerms: '',
  active: false,
};

const fieldMessages: Record<SourceFieldError, string> = {
  name: 'Name: 1–120 characters on one line.',
  kind: 'Type: choose RSS feed or API.',
  baseUrl: 'Address: a complete http(s):// address.',
  baseUrlCredential:
    'Address: must not contain a user name, password, key or token. Put the key on the server and enter only its name below.',
  apiKeyRef:
    'Key reference: enter only the NAME of the server-side key, e.g. BDA_SOURCE_NASA_API_KEY – never the key itself.',
  apiKeyRefMissing: 'An active API source needs a key reference. Add one or leave it inactive.',
  fetchIntervalMinutes: 'Fetch interval: whole minutes between 15 and 10080 (one week).',
  usageTerms: 'Usage terms: describe licence and credit rules (up to 2000 characters).',
  active: 'Active: on or off.',
  unknownField: 'The form sent an unexpected field.',
};

async function sourceRequest(path: string, init?: { method: string; body: string }) {
  const response = await fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...(init
      ? { method: init.method, body: init.body, headers: { 'Content-Type': 'application/json' } }
      : {}),
  });
  const body = (await response.json().catch(() => null)) as
    | (Source & { items?: Source[] })
    | { error?: { code?: string; details?: { field?: string } } }
    | null;
  return { status: response.status, body };
}

function errorText(status: number, body: unknown): string {
  const error = (
    body as { error?: { code?: string; message?: string; details?: { field?: string } } } | null
  )?.error;
  if (status === 401) return 'Your administrator session ended. Sign in again.';
  // 081: the server refuses unsafe feed addresses with a fixed, value-free reason.
  if (status === 400 && error?.code === 'unsafe_url') {
    return 'Address: ' + (error.message ?? 'this address is not allowed') + '.';
  }
  if (status === 409) return 'Name: another source already uses this name.';
  if (status === 400 && error?.details?.field) {
    return error.details.field
      .split(',')
      .map((field) => fieldMessages[field as SourceFieldError] ?? 'Check the field ' + field + '.')
      .join(' ');
  }
  if (status === 404) return 'This source no longer exists. Reload the list.';
  return 'The source service is temporarily unavailable. Nothing was changed; try again.';
}

function formatTime(iso: string | null) {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function intervalLabel(minutes: number) {
  if (minutes % 1440 === 0) return 'every ' + minutes / 1440 + ' d';
  if (minutes % 60 === 0) return 'every ' + minutes / 60 + ' h';
  return 'every ' + minutes + ' min';
}

function SourceForm({
  initial,
  submitLabel,
  idPrefix,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  submitLabel: string;
  idPrefix: string;
  onSubmit: (draft: Draft) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const id = (name: string) => idPrefix + '-' + name;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const problem = await onSubmit(draft);
    setBusy(false);
    if (problem) setError(problem);
  }

  return (
    <form className="source-form" onSubmit={submit} aria-describedby={id('error')}>
      <div className="source-form-grid">
        <label htmlFor={id('name')}>Name</label>
        <input
          id={id('name')}
          value={draft.name}
          maxLength={120}
          required
          onChange={(e) => set('name', e.target.value)}
        />
        <label htmlFor={id('kind')}>Type</label>
        <select
          id={id('kind')}
          value={draft.kind}
          onChange={(e) => set('kind', e.target.value as Draft['kind'])}
        >
          <option value="rss">RSS / Atom feed</option>
          <option value="api">API</option>
        </select>
        <label htmlFor={id('url')}>Address</label>
        <input
          id={id('url')}
          type="url"
          inputMode="url"
          value={draft.baseUrl}
          maxLength={2048}
          required
          onChange={(e) => set('baseUrl', e.target.value)}
        />
        <label htmlFor={id('key')}>Key reference</label>
        <div>
          <input
            id={id('key')}
            value={draft.apiKeyRef}
            maxLength={64}
            placeholder="BDA_SOURCE_…"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={id('key-hint')}
            onChange={(e) => set('apiKeyRef', e.target.value.toUpperCase())}
          />
          <small id={id('key-hint')} className="muted">
            Name of the key stored on the server, not the key itself. Leave empty for open feeds.
          </small>
        </div>
        <label htmlFor={id('interval')}>Fetch interval (minutes)</label>
        <input
          id={id('interval')}
          type="number"
          min={15}
          max={10080}
          step={1}
          value={draft.fetchIntervalMinutes}
          required
          onChange={(e) => set('fetchIntervalMinutes', e.target.value)}
        />
        <label htmlFor={id('terms')}>Usage terms</label>
        <textarea
          id={id('terms')}
          value={draft.usageTerms}
          maxLength={2000}
          rows={3}
          required
          placeholder="Licence, required credit line, fetch limits"
          onChange={(e) => set('usageTerms', e.target.value)}
        />
        <span />
        <label className="source-checkbox" htmlFor={id('active')}>
          <input
            id={id('active')}
            type="checkbox"
            checked={draft.active}
            onChange={(e) => set('active', e.target.checked)}
          />
          Active (fetched and offered to all videos)
        </label>
      </div>
      <p id={id('error')} className="auth-error" role="alert" hidden={!error}>
        {error}
      </p>
      <div className="source-form-actions">
        <button className="button button-primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        <button className="button button-secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function toPayload(draft: Draft) {
  return {
    name: draft.name,
    kind: draft.kind,
    baseUrl: draft.baseUrl,
    apiKeyRef: draft.apiKeyRef.trim() || null,
    fetchIntervalMinutes: Number(draft.fetchIntervalMinutes),
    usageTerms: draft.usageTerms,
    active: draft.active,
  };
}

function SourceCard({ source, onChanged }: { source: Source; onChanged: (next: Source) => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [live, setLive] = useState<LiveTest | null>(null);
  const [credential, setCredential] = useState<CredentialTest | null>(null);
  const headingId = 'source-' + source.id + '-name';

  async function patch(change: Record<string, unknown>) {
    const { status, body } = await sourceRequest('/api/v1/sources/' + source.id, {
      method: 'PATCH',
      body: JSON.stringify(change),
    });
    if (status === 200) {
      onChanged(body as Source);
      return null;
    }
    return errorText(status, body);
  }

  async function toggle() {
    setBusy(true);
    setMessage('');
    const problem = await patch({ active: !source.active });
    setBusy(false);
    setMessage(problem ?? (source.active ? 'Deactivated.' : 'Activated.'));
  }

  async function liveTest() {
    setBusy(true);
    setMessage(source.kind === 'api' ? 'Testing the key with the provider…' : 'Fetching the feed…');
    setLive(null);
    setCredential(null);
    const { status, body } = await sourceRequest('/api/v1/sources/' + source.id + '/test', {
      method: 'POST',
      body: '{}',
    });
    setBusy(false);
    if (status === 200 && body && 'credential' in body) {
      const test = body as unknown as { credential: CredentialTest; source: Source | null };
      if (test.source) onChanged(test.source);
      setCredential(test.credential);
      setMessage('');
      return;
    }
    if (status === 200) {
      const test = body as unknown as LiveTest & { source: Source | null };
      if (test.source) onChanged(test.source);
      setLive(test);
      setMessage('');
      return;
    }
    const error = (body as { error?: { details?: { feedError?: string; status?: number } } } | null)
      ?.error;
    if (status === 502 && error?.details?.feedError) {
      setMessage(
        'Test failed: ' +
          (feedErrorText[error.details.feedError] ?? 'the feed could not be read') +
          (error.details.status ? ' (HTTP ' + error.details.status + ')' : '') +
          '. Nothing was changed; try again later.',
      );
    } else setMessage(errorText(status, body));
  }

  async function check() {
    if (source.builtIn || source.kind === 'rss' || source.credential?.provider) return liveTest();
    setBusy(true);
    setMessage('');
    const { status, body } = await sourceRequest('/api/v1/sources/' + source.id);
    setBusy(false);
    if (status === 200) {
      onChanged(body as Source);
      setCheckedAt(new Date().toISOString());
    } else setMessage(errorText(status, body));
  }

  return (
    <li
      className="source-card panel-card"
      data-source-active={source.active ? 'true' : 'false'}
      aria-labelledby={headingId}
    >
      <div className="source-card-head">
        <h3 id={headingId}>{source.name}</h3>
        {source.builtIn ? <span className="source-badge">Built-in adapter</span> : null}
        <span className="source-badge">{source.kind === 'rss' ? 'RSS' : 'API'}</span>
        <span className={'source-status source-status-' + (source.active ? 'on' : 'off')}>
          {source.active ? 'Active' : 'Inactive'}
        </span>
      </div>
      <dl className="source-facts">
        <dt>Topic</dt>
        <dd data-topic={topicOf(source)}>{topicLabels[topicOf(source)] ?? topicOf(source)}</dd>
        <dt>Address</dt>
        <dd className="source-url">{source.baseUrl}</dd>
        <dt>Last successful fetch</dt>
        <dd>{formatTime(source.lastSuccessAt)}</dd>
        <dt>Interval</dt>
        <dd>{intervalLabel(source.fetchIntervalMinutes)}</dd>
        <dt>Key</dt>
        <dd data-key-status={source.apiKey.status}>
          {source.apiKey.ref ? (
            <>
              Referenced as <code>{source.apiKey.ref}</code> (value stays on the server)
            </>
          ) : (
            'None'
          )}
        </dd>
        {source.credential ? (
          <>
            <dt>Key on server</dt>
            <dd data-credential-configured={source.credential.configured ? 'true' : 'false'}>
              {source.credential.configured ? 'Set' : 'Not set'}
              {source.credential.provider
                ? ' · tested with ' + source.credential.provider.name
                : ' · no vetted provider for this address (configuration check only)'}
            </dd>
          </>
        ) : null}
        <dt>Usage terms</dt>
        <dd>{source.usageTerms}</dd>
      </dl>
      <ul className="source-warnings" aria-label={'Notes for ' + source.name}>
        {source.warnings.map((w) => (
          <li key={w.code} data-warning={w.code} data-level={w.level}>
            <span className="source-warning-level">
              {w.level === 'warning' ? 'Warning' : 'Note'}
            </span>{' '}
            {w.message}
          </li>
        ))}
      </ul>
      {checkedAt ? (
        <p className="muted source-checked" role="status">
          Configuration checked {formatTime(checkedAt)}:{' '}
          {source.warnings.some((w) => w.level === 'warning')
            ? 'see the warnings above.'
            : 'no problems found.'}
        </p>
      ) : null}
      {credential ? (
        <p
          className="source-checked source-credential"
          role="status"
          data-credential-status={credential.status}
        >
          <strong>Key test {formatTime(credential.checkedAt)}:</strong>{' '}
          {credentialText[credential.status]}
          {credential.status === 'valid' && (credential.httpStatus ?? 0) >= 500
            ? ' The service behind the key answered with a temporary error (HTTP ' +
              credential.httpStatus +
              ').'
            : credential.httpStatus
              ? ' HTTP ' + credential.httpStatus + '.'
              : ''}
          {credential.status !== 'missing' ? ' Took ' + credential.durationMs + ' ms.' : ''}
          {credential.quota
            ? ' Quota: ' +
              credential.quota.remaining +
              ' of ' +
              credential.quota.limit +
              ' requests left.'
            : ''}
        </p>
      ) : null}
      {live ? (
        <div className="source-live" role="status" data-live-status={live.status}>
          <p className="source-checked">
            <strong>Live test {formatTime(live.checkedAt)}:</strong>{' '}
            {live.status === 'not_modified'
              ? 'the feed has not changed since the last fetch.'
              : live.total +
                (live.total === 1 ? ' entry' : ' entries') +
                ' from this source' +
                (live.filteredOut
                  ? ' (' + live.filteredOut + ' other items in the feed were left out)'
                  : '') +
                '.'}
            {live.repairs.length
              ? ' The publisher’s feed has a small XML defect that was repaired automatically.'
              : ''}
          </p>
          {live.items.length ? (
            <ol className="source-live-items" aria-label={'Latest entries from ' + source.name}>
              {live.items.map((item) => (
                <li key={item.url}>
                  <a href={item.url} target="_blank" rel="noopener noreferrer">
                    {item.title}
                  </a>
                  <span className="muted">
                    {' · '}
                    {item.publishedAt ? formatTime(item.publishedAt) : 'no date'}
                    {item.author ? ' · ' + item.author : ''}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <SourceForm
          idPrefix={'edit-' + source.id}
          submitLabel="Save changes"
          initial={{
            name: source.name,
            kind: source.kind,
            baseUrl: source.baseUrl,
            apiKeyRef: source.apiKey.ref ?? '',
            fetchIntervalMinutes: String(source.fetchIntervalMinutes),
            usageTerms: source.usageTerms,
            active: source.active,
          }}
          onCancel={() => setEditing(false)}
          onSubmit={async (draft) => {
            const problem = await patch(toPayload(draft));
            if (!problem) {
              setEditing(false);
              setMessage('Saved.');
            }
            return problem;
          }}
        />
      ) : (
        <div className="source-actions">
          <button className="button button-secondary" type="button" disabled={busy} onClick={check}>
            Test
          </button>
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={toggle}
          >
            {source.active ? 'Deactivate' : 'Activate'}
          </button>
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={() => {
              setMessage('');
              setEditing(true);
            }}
          >
            Edit
          </button>
        </div>
      )}
      <p className="source-message" role="status">
        {message}
      </p>
    </li>
  );
}

export function SourceRegister({
  onRegisterChange,
}: {
  /** Roadmap 132: told after every load or change, so step 2 can compare with the snapshot. */
  onRegisterChange?: () => void;
} = {}) {
  const [sources, setSources] = useState<Source[] | null>(null);
  useEffect(() => {
    if (sources) onRegisterChange?.();
  }, [sources, onRegisterChange]);
  const [loadError, setLoadError] = useState<LoadError>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  const [offers, setOffers] = useState<BuiltInOffer[]>([]);
  const [offerError, setOfferError] = useState('');
  const [topic, setTopic] = useState('all');

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { status, body } = await sourceRequest('/api/v1/sources');
      if (status === 200) {
        const data = body as unknown as { items: Source[]; builtIns?: BuiltInOffer[] };
        setSources(data.items);
        setOffers(data.builtIns ?? []);
      } else setLoadError(status === 401 ? 'session_expired' : 'service_unavailable');
    } catch {
      setLoadError('service_unavailable');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeCount = sources?.filter((s) => s.active).length ?? 0;
  const topicsPresent = [...new Set((sources ?? []).map(topicOf))].sort();
  const visible = (sources ?? []).filter((s) => topic === 'all' || topicOf(s) === topic);
  const openOffers = offers.filter(
    (offer) => !offer.added && !sources?.some((s) => s.baseUrl === offer.baseUrl),
  );

  async function addBuiltIn(offer: BuiltInOffer) {
    setOfferError('');
    const { status, body } = await sourceRequest('/api/v1/sources', {
      method: 'POST',
      body: JSON.stringify({ builtIn: offer.adapter }),
    });
    if (status !== 201) {
      setOfferError(errorText(status, body));
      return;
    }
    const created = body as Source;
    setSources((current) =>
      [...(current ?? []), created].sort((a, b) =>
        a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
      ),
    );
    setNotice('Added ' + created.name);
  }

  return (
    <section
      id="source-register"
      className="panel-card source-register"
      aria-labelledby="source-register-heading"
    >
      <div className="source-register-head">
        <div>
          <h2 id="source-register-heading">Source register</h2>
          <p className="muted">
            Sources are set up once and shared by every video. Changes here apply to all projects;
            nothing is configured per video.
          </p>
        </div>
        {!adding ? (
          <button
            className="button button-primary"
            type="button"
            onClick={() => {
              setNotice('');
              setAdding(true);
            }}
          >
            + Add source
          </button>
        ) : null}
      </div>
      {sources && openOffers.length ? (
        <div className="source-offers">
          <h3>Built-in sources</h3>
          <p className="muted">
            Vetted official feeds with a fixed address and documented usage terms. They are added
            inactive.
          </p>
          <div className="source-actions">
            {openOffers.map((offer) => (
              <button
                key={offer.adapter}
                className="button button-secondary"
                type="button"
                onClick={() => void addBuiltIn(offer)}
              >
                + Add {offer.name}
              </button>
            ))}
          </div>
          <p className="auth-error" role="alert" hidden={!offerError}>
            {offerError}
          </p>
        </div>
      ) : null}
      {sources && topicsPresent.length > 1 ? (
        <div className="source-filter">
          <label htmlFor="source-topic-filter">Topic</label>
          <select id="source-topic-filter" value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="all">All topics</option>
            {topicsPresent.map((t) => (
              <option key={t} value={t}>
                {topicLabels[t] ?? t}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {sources ? (
        <p className="source-summary" role="status">
          {sources.length} {sources.length === 1 ? 'source' : 'sources'} · {activeCount} active
          {topic !== 'all'
            ? ' · showing ' + visible.length + ' (' + (topicLabels[topic] ?? topic) + ')'
            : ''}
          {notice ? ' · ' + notice : ''}
        </p>
      ) : null}
      {adding ? (
        <div className="source-add">
          <h3>Add source</h3>
          <SourceForm
            idPrefix="new-source"
            submitLabel="Add source"
            initial={emptyDraft}
            onCancel={() => setAdding(false)}
            onSubmit={async (draft) => {
              const { status, body } = await sourceRequest('/api/v1/sources', {
                method: 'POST',
                body: JSON.stringify(toPayload(draft)),
              });
              if (status !== 201) return errorText(status, body);
              const created = body as Source;
              setSources((current) =>
                [...(current ?? []), created].sort((a, b) =>
                  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
                ),
              );
              setAdding(false);
              setNotice('Added ' + created.name);
              return null;
            }}
          />
        </div>
      ) : null}
      {loadError ? (
        <UiState
          kind={loadError}
          id="source-register-error"
          actions={{
            retry: { onClick: () => void load() },
            sign_in: { href: '/admin/login' },
            go_dashboard: { href: '/admin' },
          }}
        />
      ) : sources === null ? (
        <p className="muted loading" role="status">
          Loading sources…
        </p>
      ) : sources.length === 0 && !adding ? (
        <UiState
          kind="empty"
          id="source-register-empty"
          override={{
            title: 'No sources yet',
            body: 'Add the first approved RSS feed or API. It will be available to every video.',
          }}
          actions={{ create: { onClick: () => setAdding(true) } }}
        />
      ) : (
        <ul className="source-list">
          {visible.map((source) => (
            <SourceCard
              key={source.id}
              source={source}
              onChanged={(next) =>
                setSources((current) => (current ?? []).map((s) => (s.id === next.id ? next : s)))
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}
