'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Roadmap 106 (DEC-156): the rights review of one asset approved for the project, in the
 * gallery's detail panel. Part 1 records the asset's license (the rights chain of 097, for
 * every project); part 2 confirms, holds or blocks the asset for this project. Approving is
 * only possible once the film gate passes; a later license or file change makes it pending.
 */
type Effective = {
  status: 'approved' | 'pending' | 'blocked';
  reasons: string[];
  credit: string | null;
  approvable: boolean;
};
type RecordDto = { revision: number; status: string; reason: string; createdAt: string };
type History = {
  item: {
    asset: { fileSha256: string | null; rights: { film: { reasons: string[] } } };
    effective: Effective;
  };
  history: RecordDto[];
};

export const PROJECT_RIGHTS_LABELS: Record<string, string> = {
  approved: 'Approved for this project',
  pending: 'Project rights pending',
  blocked: 'Blocked for this project',
};
const REASON_LABELS: Record<string, string> = {
  rights_unreviewed: 'The rights of this file are not reviewed yet',
  rights_blocked: 'The rights review does not allow this file in a film',
  confirmation_missing: 'Not yet confirmed for this project',
  confirmed_pending: 'Marked as pending for this project',
  confirmed_blocked: 'Blocked for this project',
  license_changed: 'The license record changed after the project confirmation',
  file_changed: 'The file changed after the project confirmation',
  credit_missing: 'A required credit line is missing',
};
const LICENSE_KINDS: [string, string][] = [
  ['public_domain', 'Public domain'],
  ['government_work', 'Government work (e.g. NASA)'],
  ['cc0', 'CC0'],
  ['cc_by', 'CC BY'],
  ['cc_by_sa', 'CC BY-SA'],
  ['cc_by_nc', 'CC BY-NC'],
  ['cc_by_nd', 'CC BY-ND'],
  ['cc_by_nc_sa', 'CC BY-NC-SA'],
  ['cc_by_nc_nd', 'CC BY-NC-ND'],
  ['provider_license', 'Provider license'],
  ['own_work', 'Own work'],
  ['written_permission', 'Written permission'],
  ['unknown', 'Unknown'],
];
const problemText = (body: unknown) =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? 'The request failed.';

const EMPTY_LICENSE = {
  status: 'cleared',
  licenseKind: 'cc_by',
  licenseName: '',
  licenseVersion: '',
  licenseUrl: '',
  attributionRequired: true,
  attribution: '',
  reason: '',
};

export function ProjectMediaRights({
  projectId,
  assetId,
  disabled,
  onChanged,
}: {
  projectId: string;
  assetId: string;
  disabled: boolean;
  onChanged: () => void;
}) {
  const url = `/api/v1/projects/${projectId}/media/${assetId}/rights`;
  const [data, setData] = useState<History | null>(null);
  const [failed, setFailed] = useState('');
  const [license, setLicense] = useState(EMPTY_LICENSE);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setFailed(problemText(body));
        return;
      }
      setFailed('');
      setData(body as History);
    } catch {
      setFailed('The project rights could not be loaded.');
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(target: string, payload: unknown, success: string) {
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      setNotice(res.ok ? success : problemText(body));
      if (res.ok) {
        await load();
        onChanged();
      }
      return res.ok;
    } finally {
      setBusy(false);
    }
  }

  async function saveLicense() {
    const blank = (s: string) => (s.trim() ? s.trim() : null);
    const cleared = license.status === 'cleared';
    const ok = await post(
      `/api/v1/media-assets/${assetId}/licenses`,
      {
        status: license.status,
        licenseKind: license.licenseKind,
        licenseName: blank(license.licenseName),
        licenseVersion: blank(license.licenseVersion),
        licenseUrl: blank(license.licenseUrl),
        attributionRequired: license.attributionRequired,
        attribution: blank(license.attribution),
        usageContexts: cleared ? ['internal_preview', 'film'] : [],
        checkedAt: cleared ? new Date().toISOString() : null,
        reason: license.reason.trim(),
      },
      'The license review is recorded.',
    );
    if (ok) setLicense(EMPTY_LICENSE);
  }

  async function decide(status: 'approved' | 'pending' | 'blocked') {
    const ok = await post(
      url,
      { status, reason: reason.trim() },
      status === 'approved'
        ? 'The file is approved for this project.'
        : status === 'pending'
          ? 'The file is marked as pending for this project.'
          : 'The file is blocked for this project.',
    );
    if (ok) setReason('');
  }

  if (failed) return <p role="alert">{failed}</p>;
  if (!data) return <p className="muted loading">Loading project rights…</p>;
  const { effective } = data.item;
  const field = (key: keyof typeof EMPTY_LICENSE) => (value: string | boolean) =>
    setLicense((l) => ({ ...l, [key]: value }));

  return (
    <section
      className="project-rights"
      aria-labelledby="project-rights-heading"
      data-project-rights={effective.status}
    >
      <h4 id="project-rights-heading">Rights for this project</h4>
      <p className="media-badge" data-project-rights-badge={effective.status}>
        {PROJECT_RIGHTS_LABELS[effective.status]}
      </p>
      {effective.credit ? <p>Credit in the film: {effective.credit}</p> : null}
      {effective.reasons.length ? (
        <ul className="project-rights-reasons">
          {effective.reasons.map((r) => (
            <li key={r}>{REASON_LABELS[r] ?? r}</li>
          ))}
        </ul>
      ) : null}

      {!effective.approvable ? (
        <form
          className="project-rights-license"
          aria-label="Record the license review"
          onSubmit={(e) => {
            e.preventDefault();
            void saveLicense();
          }}
        >
          <p className="muted">
            {data.item.asset.fileSha256
              ? 'Record the license of this file (it applies to every project).'
              : 'The file version is unknown until it is in the local cache; it can be cleared then.'}
          </p>
          <label>
            Review result
            <select
              value={license.status}
              onChange={(e) => field('status')(e.target.value)}
              disabled={disabled || busy}
            >
              <option value="cleared">Cleared for film</option>
              <option value="unreviewed">Not reviewed</option>
              <option value="blocked">Blocked</option>
              <option value="rejected">Rejected</option>
            </select>
          </label>
          <label>
            License basis
            <select
              value={license.licenseKind}
              onChange={(e) => field('licenseKind')(e.target.value)}
              disabled={disabled || busy}
            >
              {LICENSE_KINDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            License name
            <input
              value={license.licenseName}
              maxLength={200}
              onChange={(e) => field('licenseName')(e.target.value)}
              disabled={disabled || busy}
            />
          </label>
          <label>
            Version
            <input
              value={license.licenseVersion}
              maxLength={40}
              onChange={(e) => field('licenseVersion')(e.target.value)}
              disabled={disabled || busy}
            />
          </label>
          <label>
            License link
            <input
              type="url"
              value={license.licenseUrl}
              maxLength={2048}
              onChange={(e) => field('licenseUrl')(e.target.value)}
              disabled={disabled || busy}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={license.attributionRequired}
              onChange={(e) => field('attributionRequired')(e.target.checked)}
              disabled={disabled || busy}
            />
            Credit required
          </label>
          <label>
            Credit line
            <input
              value={license.attribution}
              maxLength={500}
              onChange={(e) => field('attribution')(e.target.value)}
              disabled={disabled || busy}
            />
          </label>
          <label>
            Reason
            <input
              value={license.reason}
              maxLength={1000}
              required
              onChange={(e) => field('reason')(e.target.value)}
              disabled={disabled || busy}
            />
          </label>
          <button className="button button-secondary" type="submit" disabled={disabled || busy}>
            Record license review
          </button>
        </form>
      ) : null}

      <div className="project-rights-decision">
        <label>
          Reason for this project
          <input
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
            disabled={disabled || busy}
          />
        </label>
        <div className="media-gallery-detail-actions">
          <button
            className="button button-primary"
            type="button"
            disabled={disabled || busy || !effective.approvable || reason.trim().length < 3}
            onClick={() => void decide('approved')}
          >
            Approve rights for this project
          </button>
          <button
            className="button button-secondary"
            type="button"
            disabled={disabled || busy || reason.trim().length < 3}
            onClick={() => void decide('pending')}
          >
            Mark as pending
          </button>
          <button
            className="button button-secondary"
            type="button"
            disabled={disabled || busy || reason.trim().length < 3}
            onClick={() => void decide('blocked')}
          >
            Block for this project
          </button>
        </div>
      </div>
      {notice ? (
        <p role="status" className="muted">
          {notice}
        </p>
      ) : null}
      {data.history.length ? (
        <details>
          <summary>History ({data.history.length})</summary>
          <ol className="project-rights-history">
            {data.history.map((h) => (
              <li key={h.revision}>
                {new Date(h.createdAt).toLocaleString('en-GB')} ·{' '}
                {PROJECT_RIGHTS_LABELS[h.status] ?? h.status} · {h.reason}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
