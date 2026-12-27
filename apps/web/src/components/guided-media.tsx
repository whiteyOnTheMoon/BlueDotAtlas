'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  planSceneMedia,
  wizardLicenseConfirmation,
  type MediaPlanEntry,
  type WizardLicense,
} from '@bluedotatlas/core/guided-wizard';

/**
 * Roadmap 159 (DEC-183): wizard step 5, media in two actions.
 * "Find media" runs the due media jobs (topic and scene search, preselection, 134), adds the
 * best scene proposal with a clear license to every scene that still has nothing (import,
 * project approval, download) and assigns it. "Use these media" is the rights confirmation:
 * it records the documented provider licenses, approves the media for this project, confirms
 * the scenes and documents a fallback for every scene without usable footage: the clip of the
 * neighbouring scene runs on (at most 3 scenes) or the scene borrows the nearest footage of the film
 * (DEC-190: footage everywhere). Media whose
 * license the wizard must not decide stay out, with their reason.
 */

type License = WizardLicense & { id: string };
type RightsItem = {
  asset: {
    id: string;
    kind: string;
    title: string;
    provider: string;
    fileSha256: string | null;
    license: License | null;
  };
  effective: { status: string; approvable: boolean; credit: string | null; reasons: string[] };
};
type CoverageScene = {
  segmentId: string;
  section: string;
  kind: string | null;
  subject: string | null;
  status: 'covered' | 'gap' | 'fallback' | 'generated' | 'no_intent';
  gap: number;
  fallback: { kind: string } | null;
};
type SelectionScene = {
  segmentId: string;
  assigned: string[];
  rejected: string[];
  favorites: string[];
  confirmed: boolean;
};
type Proposal = {
  rank: number;
  provider: string;
  providerAssetId: string;
  kind: string;
  title: string;
  library: { id: string } | null;
};
type State = {
  notReady: string | null;
  locked: boolean;
  scenes: CoverageScene[];
  selection: SelectionScene[];
  selectionVersion: number;
  rights: Map<string, RightsItem>;
  failedDownloads: Set<string>;
};
type Progress = { key: string; text: string; state: 'running' | 'done' | 'failed' };
type AssetState = 'approved' | 'confirmable' | 'downloading' | 'unusable';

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
const ok = (status: number) => status === 200 || status === 201;
const problemText = (body: Record<string, unknown> | null, fallback = 'The request failed.') =>
  (body?.error as { message?: string } | undefined)?.message ?? fallback;

/** Imports per "Find media" run; keeps one run short and the library tidy. */
const MAX_IMPORTS = 20;
/** Proposals tried per scene before it is left to a fallback. */
const TRIES_PER_SCENE = 4;

const searchable = (s: CoverageScene) => s.status !== 'generated' && s.status !== 'no_intent';

function assetState(item: RightsItem | undefined, failed: Set<string>): AssetState {
  if (!item) return 'unusable';
  if (item.effective.status === 'approved') return 'approved';
  // Blocked (license or a project decision) is never overridden by the wizard.
  if (item.effective.status === 'blocked') return 'unusable';
  if (item.effective.approvable) return 'confirmable';
  if (!wizardLicenseConfirmation(item.asset.license, new Date())) return 'unusable';
  if (item.asset.fileSha256) return 'confirmable';
  return failed.has(item.asset.id) ? 'unusable' : 'downloading';
}

function unusableReason(item: RightsItem | undefined, failed: Set<string>) {
  if (!item) return 'no longer approved for this project';
  const l = item.asset.license;
  if (failed.has(item.asset.id)) return 'the file could not be downloaded';
  if (item.effective.status === 'blocked') return 'blocked for this project';
  if (!l) return 'no documented license';
  if (l.status !== 'unreviewed') return 'the license review needs a decision in the expert view';
  if (l.licenseKind === 'unknown') return 'license unclear or third-party material';
  return `${l.licenseName ?? l.licenseKind}: needs a decision in the expert view`;
}

export function GuidedMedia({
  projectId,
  readonly,
  onReady,
  onNext,
}: {
  projectId: string;
  readonly: boolean;
  onReady: (ready: boolean) => void;
  onNext: () => void;
}) {
  const base = '/api/v1/projects/' + projectId;
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState('');
  const [steps, setSteps] = useState<Progress[]>([]);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<string[]>([]);

  const load = useCallback(async () => {
    const [c, s, r, k] = await Promise.all([
      call(base + '/media-coverage'),
      call(base + '/media-selection'),
      call(base + '/media-rights'),
      call('/api/v1/media-cache?status=failed'),
    ]);
    const report = c.body?.report as { scenes: CoverageScene[] } | null | undefined;
    const run = s.body?.run as { version: number } | null | undefined;
    setState({
      notReady:
        c.status !== 200
          ? problemText(c.body, 'The media could not be loaded.')
          : ((c.body?.notReady as string | null) ?? null),
      locked: !!c.body?.locked,
      scenes: report?.scenes ?? [],
      selection: (s.body?.scenes as SelectionScene[] | undefined) ?? [],
      selectionVersion: run?.version ?? 0,
      rights: new Map(
        ((r.body?.items as RightsItem[] | undefined) ?? []).map((i) => [i.asset.id, i]),
      ),
      failedDownloads: new Set(
        ((k.body?.entries as { assetId: string }[] | undefined) ?? []).map((e) => e.assetId),
      ),
    });
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  // Derived plan: the scene's first usable (or soon usable) medium, then the fallbacks.
  const view = state ? derive(state) : null;
  const ready = !!view?.ready;
  useEffect(() => onReady(ready), [ready, onReady]);

  // Files still downloading: look again every 10 s until they are there.
  const waiting = view?.downloading ?? 0;
  useEffect(() => {
    if (!waiting || busy) return;
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
  }, [waiting, busy, load]);

  function progress(key: string, text: string, s: Progress['state'] = 'running') {
    setSteps((list) => [...list.filter((p) => p.key !== key), { key, text, state: s }]);
  }

  async function find() {
    setBusy('find');
    setError('');
    setProblems([]);
    setSteps([]);
    try {
      progress('search', 'Searching the media providers for the topic and every scene…');
      const run = await call(base + '/media-workflow', 'POST', {});
      if (!ok(run.status)) {
        progress('search', 'Media search stopped', 'failed');
        setError(problemText(run.body));
        return;
      }
      const failedJobs = ((run.body?.ran as { outcome: string; detail: string | null }[]) ?? [])
        .filter((j) => j.outcome === 'failed')
        .map((j) => j.detail ?? 'A media job failed.');
      progress('search', 'Media search done', 'done');

      progress('add', 'Adding the best video to every scene without one…');
      const [sel, scenesRes, rightsRes] = await Promise.all([
        call(base + '/media-selection'),
        call(base + '/scene-media'),
        call(base + '/media-rights'),
      ]);
      const kindOf = new Map(
        ((rightsRes.body?.items as RightsItem[] | undefined) ?? []).map((i) => [
          i.asset.id,
          i.asset.kind,
        ]),
      );
      let version = (sel.body?.run as { version: number } | null)?.version ?? 0;
      const selection = (sel.body?.scenes as SelectionScene[] | undefined) ?? [];
      const proposals = new Map(
        ((scenesRes.body?.scenes as { segmentId: string; proposals: Proposal[] }[]) ?? []).map(
          (s) => [s.segmentId, s.proposals],
        ),
      );
      const notes: string[] = [...failedJobs];
      let imports = 0;
      let added = 0;
      for (const scene of selection) {
        // DEC-191: every scene needs a video; a scene with only photos looks for one, too.
        const hasVideo = scene.assigned.some((id) => kindOf.get(id) === 'video');
        if (hasVideo || imports >= MAX_IMPORTS) continue;
        const candidates = (proposals.get(scene.segmentId) ?? [])
          .filter((p) => p.kind === 'video')
          .slice(0, TRIES_PER_SCENE);
        for (const p of candidates) {
          if (imports >= MAX_IMPORTS) break;
          const asset = await libraryAsset(p);
          imports += p.library ? 0 : 1;
          if (!asset) continue;
          const license = asset.license;
          if (license?.status !== 'cleared' && !wizardLicenseConfirmation(license, new Date()))
            continue;
          const approved = await call(base + '/media', 'POST', {
            assetIds: [asset.id],
            decision: 'approved',
          });
          if (!ok(approved.status)) {
            notes.push(`“${p.title}”: ${problemText(approved.body)}`);
            continue;
          }
          const saved = await call(base + '/media-selection/scene', 'POST', {
            segmentId: scene.segmentId,
            // The video comes first; a photo the scene already had stays as a spare.
            assigned: [asset.id, ...scene.assigned.filter((id) => id !== asset.id)].slice(0, 4),
            rejected: scene.rejected.filter((id) => id !== asset.id),
            favorites: scene.favorites,
            confirmed: false,
            expectedVersion: version,
          });
          if (!ok(saved.status)) {
            notes.push(`“${p.title}”: ${problemText(saved.body)}`);
            continue;
          }
          version = (saved.body?.run as { version: number } | null)?.version ?? version + 1;
          added++;
          break;
        }
      }
      // The preselection (110) sees the new project media; manual scenes stay as they are.
      if (added) await call(base + '/media-workflow', 'POST', {});
      progress(
        'add',
        added
          ? `Video added to ${added} scene${added === 1 ? '' : 's'}`
          : 'No further video with a clear license found',
        'done',
      );
      setProblems(notes);
      await load();
      progress('ready', 'Media plan ready to check', 'done');
    } finally {
      setBusy('');
    }
  }

  /** The library item of a proposal: imported now, or the existing one (duplicate). */
  async function libraryAsset(p: Proposal) {
    let id = p.library?.id ?? null;
    if (!id) {
      const res = await call('/api/v1/media-assets/import', 'POST', {
        provider: p.provider,
        providerAssetId: p.providerAssetId,
      });
      if (res.status === 201) return res.body as { id: string; license: License | null };
      const err = res.body?.error as { code?: string; details?: { field?: string } } | undefined;
      if (res.status === 409 && err?.code === 'duplicate') id = err.details?.field ?? null;
      if (!id) return null;
    }
    const res = await call('/api/v1/media-assets/' + id);
    return res.status === 200 ? (res.body as { id: string; license: License | null }) : null;
  }

  async function use() {
    if (!state || !view) return;
    setBusy('use');
    setError('');
    setProblems([]);
    setSteps([]);
    const notes: string[] = [];
    try {
      progress('rights', 'Recording the licenses and the rights for this project…');
      let confirmed = 0;
      for (const id of view.used) {
        const item = state.rights.get(id);
        if (assetState(item, state.failedDownloads) !== 'confirmable' || !item) continue;
        if (!item.effective.approvable) {
          const payload = wizardLicenseConfirmation(item.asset.license, new Date());
          const lic = payload
            ? await call(`/api/v1/media-assets/${id}/licenses`, 'POST', payload)
            : null;
          if (!lic || !ok(lic.status)) {
            notes.push(`“${item.asset.title}”: ${problemText(lic?.body ?? null)}`);
            continue;
          }
        }
        const rights = await call(`${base}/media/${id}/rights`, 'POST', {
          status: 'approved',
          reason: 'Confirmed in the production wizard (license and credit checked).',
        });
        if (!ok(rights.status)) {
          notes.push(`“${item.asset.title}”: ${problemText(rights.body)}`);
          continue;
        }
        confirmed++;
      }
      progress(
        'rights',
        `Rights confirmed for ${confirmed} medi${confirmed === 1 ? 'um' : 'a'}`,
        'done',
      );

      progress('scenes', 'Confirming the scenes and documenting fallbacks…');
      const [r, s] = await Promise.all([
        call(base + '/media-rights'),
        call(base + '/media-selection'),
      ]);
      const rights = new Map(
        ((r.body?.items as RightsItem[] | undefined) ?? []).map((i) => [i.asset.id, i]),
      );
      let version = (s.body?.run as { version: number } | null)?.version ?? 0;
      const selection = (s.body?.scenes as SelectionScene[] | undefined) ?? [];
      const cleared = (id: string) => rights.get(id)?.effective.status === 'approved';
      for (const scene of selection) {
        const keep = scene.assigned.filter(cleared);
        const drop = scene.assigned.filter((id) => !cleared(id));
        if (!scene.assigned.length || (scene.confirmed && !drop.length)) continue;
        const saved = await call(base + '/media-selection/scene', 'POST', {
          segmentId: scene.segmentId,
          assigned: keep,
          rejected: [...new Set([...scene.rejected, ...drop])],
          favorites: scene.favorites.filter((id) => !drop.includes(id)),
          confirmed: true,
          expectedVersion: version,
        });
        if (!ok(saved.status)) {
          notes.push(`Scene ${scene.segmentId}: ${problemText(saved.body)}`);
          continue;
        }
        version = (saved.body?.run as { version: number } | null)?.version ?? version + 1;
      }
      const after = selection.map((x) => ({ ...x, assigned: x.assigned.filter(cleared) }));
      const plan = planSceneMedia(
        state.scenes.map((sc) => mediaInput(sc, after, rights, () => true)),
      );
      let fallbacks = 0;
      for (const entry of plan) {
        const scene = state.scenes.find((x) => x.segmentId === entry.segmentId)!;
        const kind =
          entry.use === 'continue_clip'
            ? 'continue_clip'
            : entry.use === 'generated_graphic'
              ? 'generated_graphic'
              : entry.use === 'media' && scene.gap > 0
                ? 'longer_shots'
                : null;
        if (!kind || scene.fallback?.kind === kind) continue;
        const reason =
          kind === 'continue_clip'
            ? `Footage is scarce: the clip of the ${entry.from} scene runs on here.`
            : kind === 'generated_graphic'
              ? 'No own footage found: this scene shows the nearest footage of the film.'
              : 'One medium is shown longer instead of several shots.';
        const fb = await call(base + '/media-coverage', 'POST', {
          segmentId: entry.segmentId,
          kind,
          reason,
        });
        if (!ok(fb.status)) notes.push(`Scene ${entry.segmentId}: ${problemText(fb.body)}`);
        else fallbacks++;
      }
      progress('scenes', `Scenes confirmed, ${fallbacks} fallback(s) documented`, 'done');
      setProblems(notes);
      await load();
    } finally {
      setBusy('');
    }
  }

  if (!state || !view)
    return (
      <p role="status" className="loading">
        Loading the media…
      </p>
    );
  if (state.notReady)
    return (
      <p data-media-not-ready>
        Approve the script first (step 4); the media are searched for its scenes.
      </p>
    );
  const disabled = readonly || state.locked || !!busy;
  const anyMedia = view.used.length > 0;

  const noIntent = state.scenes.filter((sc) => sc.status === 'no_intent').length;
  return (
    <>
      <p className="muted">
        “Find media” searches NASA and Wikimedia Commons for the topic and every scene and adds the
        best video with a clear license: every scene shows a video. When videos are scarce, a clip
        runs on over up to 3 scenes; otherwise the scene shows the nearest video of the film. Photos
        are only used when the film has no video at all. “Use these media” confirms the licenses and
        credits listed below for this project. No cost.
      </p>
      {!readonly ? (
        <div className="guided-actions">
          <button
            type="button"
            className={anyMedia ? 'button button-secondary' : 'button button-primary'}
            disabled={disabled}
            aria-busy={busy === 'find'}
            onClick={() => void find()}
            data-find-media
          >
            {busy === 'find' ? 'Searching…' : anyMedia ? 'Search again' : 'Find media'}
          </button>
        </div>
      ) : null}
      {steps.length ? (
        <ol className="guided-progress" aria-label="Media progress" aria-live="polite">
          {steps.map((s) => (
            <li key={s.key} data-progress={s.state}>
              {s.text}
            </li>
          ))}
        </ol>
      ) : null}
      {error ? (
        <p role="alert" className="form-error" data-guided-media-error>
          {error}
        </p>
      ) : null}
      {noIntent ? (
        <p role="alert" className="form-error" data-media-no-intent={noIntent}>
          {noIntent} scene(s) have no visual idea yet, so no media can be searched for them. Go back
          to step 4 and approve the script once more; the visual ideas are added first.
        </p>
      ) : null}
      {problems.length ? (
        <ul className="handoff-issues" aria-label="Media problems" data-media-problems>
          {problems.map((m, i) => (
            <li key={i} data-level="warning">
              {m}
            </li>
          ))}
        </ul>
      ) : null}
      <div
        className="guided-result"
        data-guided-media
        data-media-ready={String(view.ready)}
        data-media-used={view.used.length}
        data-media-continued={view.plan.filter((p) => p.use === 'continue_clip').length}
        data-media-graphics={view.plan.filter((p) => p.use === 'generated_graphic').length}
      >
        <p>
          <strong>
            {view.plan.filter((p) => p.use === 'media').length} scene(s) with footage ·{' '}
            {view.plan.filter((p) => p.use === 'continue_clip').length} with a clip running on ·{' '}
            {view.plan.filter((p) => p.use === 'generated_graphic').length} with borrowed footage
          </strong>
          {view.ready ? ' · confirmed' : ''}
        </p>
        <ol className="guided-media-list" aria-label="Media per scene">
          {view.plan.map((entry, i) => {
            const scene = state.scenes[i]!;
            const item = entry.assetId ? state.rights.get(entry.assetId) : undefined;
            return (
              <li
                key={entry.segmentId}
                data-media-scene={entry.segmentId}
                data-media-use={entry.use}
              >
                <strong>{scene.subject ?? scene.section}</strong>
                <span className="muted">
                  {' '}
                  ·{' '}
                  {scene.status === 'no_intent'
                    ? 'no visual idea yet (step 4)'
                    : describe(entry, item)}
                </span>
                {entry.use === 'media' && item ? (
                  <LicenseLine item={item} state={assetState(item, state.failedDownloads)} />
                ) : null}
              </li>
            );
          })}
        </ol>
        {view.unusable.length ? (
          <div data-media-unusable>
            <p>Left out (the scenes get a fallback):</p>
            <ul>
              {view.unusable.map((id) => (
                <li key={id}>
                  {state.rights.get(id)?.asset.title ?? id}:{' '}
                  {unusableReason(state.rights.get(id), state.failedDownloads)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {waiting ? (
          <p role="status" data-media-downloading={waiting}>
            {waiting} file{waiting === 1 ? ' is' : 's are'} still downloading; this page checks
            again every few seconds.
          </p>
        ) : null}
        <div className="guided-actions">
          {view.ready ? (
            <button
              type="button"
              className="button button-primary"
              onClick={onNext}
              data-media-next
            >
              Continue to voice →
            </button>
          ) : !readonly ? (
            <button
              type="button"
              className="button button-primary"
              disabled={disabled || waiting > 0}
              aria-busy={busy === 'use'}
              onClick={() => void use()}
              data-use-media
            >
              {busy === 'use' ? 'Confirming…' : 'Use these media'}
            </button>
          ) : null}
        </div>
      </div>
      <p className="muted">
        To pick media by hand, use the{' '}
        <Link href={`/admin/projects/${projectId}/studio/media-library`}>expert view</Link>.
      </p>
    </>
  );
}

function LicenseLine({ item, state }: { item: RightsItem; state: AssetState }) {
  const l = item.asset.license;
  return (
    <span className="guided-license" data-asset-state={state}>
      {' '}
      ({item.asset.kind}, {item.asset.provider.replace(/_/g, ' ')}
      {l?.licenseName ? (
        <>
          ,{' '}
          {l.licenseUrl ? (
            <a href={l.licenseUrl} target="_blank" rel="noreferrer">
              {l.licenseName}
            </a>
          ) : (
            l.licenseName
          )}
        </>
      ) : null}
      {item.effective.credit || l?.attribution
        ? `, credit: ${item.effective.credit ?? l?.attribution}`
        : ''}
      {state === 'approved' ? ', rights confirmed' : state === 'downloading' ? ', downloading' : ''}
      )
    </span>
  );
}

function describe(entry: MediaPlanEntry, item: RightsItem | undefined) {
  switch (entry.use) {
    case 'media':
      return `“${item?.asset.title ?? 'medium'}”`;
    case 'continue_clip':
      return `the clip of the ${entry.from} scene runs on${item ? ` (“${item.asset.title}”)` : ''}`;
    case 'generated_graphic':
      return 'no own footage: shows the nearest footage of the film';
    default:
      return 'map, diagram or title built by the renderer';
  }
}

function mediaInput(
  scene: CoverageScene,
  selection: SelectionScene[],
  rights: Map<string, RightsItem>,
  usable: (id: string) => boolean,
) {
  const sel = selection.find((x) => x.segmentId === scene.segmentId);
  const id = (sel?.assigned ?? []).find((a) => rights.has(a) && usable(a)) ?? null;
  return {
    segmentId: scene.segmentId,
    searchable: searchable(scene),
    medium: id ? { assetId: id, kind: rights.get(id)!.asset.kind } : null,
  };
}

function derive(state: State) {
  const status = (id: string) => assetState(state.rights.get(id), state.failedDownloads);
  const used = [
    ...new Set(
      state.selection.flatMap((s) =>
        state.scenes.some((c) => c.segmentId === s.segmentId && searchable(c)) ? s.assigned : [],
      ),
    ),
  ];
  const plan = planSceneMedia(
    state.scenes.map((sc) =>
      mediaInput(sc, state.selection, state.rights, (id) => status(id) !== 'unusable'),
    ),
  );
  const unusable = used.filter((id) => status(id) === 'unusable');
  const downloading = used.filter((id) => status(id) === 'downloading').length;
  // Ready: every scene shows confirmed footage, or its documented fallback matches the plan.
  const ready =
    state.scenes.length > 0 &&
    !downloading &&
    state.scenes.every((sc) => sc.status !== 'no_intent') &&
    plan.every((entry, i) => {
      const scene = state.scenes[i]!;
      if (entry.use === 'renderer') return true;
      const sel = state.selection.find((x) => x.segmentId === entry.segmentId);
      if (entry.use === 'media')
        return (
          status(entry.assetId!) === 'approved' &&
          !!sel?.confirmed &&
          (scene.gap === 0 || !!scene.fallback)
        );
      return scene.fallback?.kind === entry.use;
    });
  return { used, plan, unusable, downloading, ready };
}
