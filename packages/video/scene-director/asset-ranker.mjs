// Roadmap 054: media selection with explainable priorities.
// Rates how well a candidate fits a need (motif, place, period, resolution, licence,
// quality, repetition) and selects automatically only what has passed every gate.
// An unsuitable or unreviewed asset is never set without a recorded approval; a blocked
// licence or a clip that is physically too short cannot be approved at all.
// Pure functions; selection records are plain JSON so they can be stored and reviewed.

export const FPS = 30;

/** Gates: code → [approvable, description]. A failed gate stops automatic selection. */
export const GATES = Object.freeze({
  RIGHTS_BLOCKED: [false, 'Licence blocked in the rights manifest'],
  TOO_SHORT: [false, 'Usable part of the clip is shorter than the shot'],
  RIGHTS_UNREVIEWED: [true, 'Rights not approved in a manifest'],
  NOT_CLEARED_FOR_PUBLICATION: [true, 'Approved for private tests only, not for publication'],
  NOT_VIEWED: [true, 'No owner viewing approval (contact sheet)'],
  QUALITY_ISSUE: [true, 'Known quality problem (burned-in text, logos, unusable part)'],
  RESOLUTION_LOW: [true, 'Below the minimum resolution'],
  NO_MOTIF: [true, 'Shows none of the wanted motifs'],
});

/** Points per factor; the sum is at most 100 before the repetition penalty. */
export const WEIGHTS = Object.freeze({
  motif: 40,
  place: 15,
  period: 15,
  resolution: 10,
  licence: 10,
  quality: 10,
  repetition: 8,
});

export const RANKER_DEFAULTS = Object.freeze({
  minWidth: 1920,
  minIn: 3,
  tailGuard: 3,
  purpose: 'private_test',
});

const yearOf = (value) => {
  const m = String(value ?? '').match(/(19|20)\d\d/);
  return m ? Number(m[0]) : null;
};

/**
 * Candidates from rights manifests (rights, size, length, viewing approval) joined with a
 * media catalog (motifs, place, year, shot size, known issues). Manifest entries without a
 * catalog row are kept with empty motifs: the ranker then refuses them (NO_MOTIF).
 */
export function candidatesFromManifests(manifests, catalog) {
  const byId = new Map((catalog?.items ?? []).map((x) => [x.id, x]));
  const out = new Map();
  for (const manifest of manifests) {
    for (const a of manifest.assets ?? []) {
      const c = byId.get(a.asset_id) ?? {};
      // 063/V2 manifests: `technical`; pilot manifest: ffprobe of the original file.
      const probe = a.technical_original_media_probe ?? a.file_media_probe ?? {};
      const t = {
        width: a.technical?.width ?? probe.width,
        duration_s: a.technical?.duration_s ?? probe.duration_seconds,
      };
      out.set(a.asset_id, {
        id: a.asset_id,
        title: a.title ?? '',
        motifs: c.motifs ?? [],
        place: c.place ?? [],
        year: c.year ?? yearOf(a.observed_at_utc),
        width: t.width ?? c.width ?? null,
        seconds: t.duration_s ?? c.seconds ?? null,
        usableFrom: a.usable_from_s ?? c.usableFrom ?? 0,
        rights: {
          status: String(a.rights_status ?? 'UNREVIEWED').toUpperCase(),
          scope: a.approval_scope ?? null,
          publicationAuthorized:
            manifest.publication_authorized === true && a.publication_authorized !== false,
        },
        viewed: Boolean(a.operator_viewing_approval || a.visual_check || a.user_visual_feedback),
        issues: c.issues ?? [],
      });
    }
  }
  return [...out.values()];
}

/**
 * What a shot needs. `motifs` from the text or storyboard; `place` and `period` optional.
 * @typedef {{ id: string, motifs: string[], place?: string[], period?: { from: number, to: number }, seconds: number }} Need
 */

/** Gates that fail for this candidate and need. */
export function gatesFor(need, candidate, options = {}) {
  const o = { ...RANKER_DEFAULTS, ...options };
  const failed = [];
  const fail = (gate, note) => failed.push({ gate, approvable: GATES[gate][0], note });
  const r = candidate.rights;
  if (r.status === 'BLOCKED') fail('RIGHTS_BLOCKED', `rights_status ${r.status}`);
  else if (r.status !== 'APPROVED') fail('RIGHTS_UNREVIEWED', `rights_status ${r.status}`);
  if (o.purpose === 'publication' && r.status === 'APPROVED' && !r.publicationAuthorized)
    fail('NOT_CLEARED_FOR_PUBLICATION', `scope ${r.scope ?? 'none'}`);
  if (!candidate.viewed) fail('NOT_VIEWED', 'no contact-sheet approval recorded');
  if (candidate.issues.length) fail('QUALITY_ISSUE', candidate.issues.join('; '));
  if (candidate.width !== null && candidate.width < o.minWidth)
    fail('RESOLUTION_LOW', `${candidate.width} px < ${o.minWidth} px`);
  if (candidate.seconds !== null) {
    const usable = candidate.seconds - Math.max(o.minIn, candidate.usableFrom ?? 0) - o.tailGuard;
    if (usable < need.seconds)
      fail('TOO_SHORT', `usable ${usable.toFixed(1)} s < ${need.seconds.toFixed(1)} s`);
  }
  if (!candidate.motifs.some((m) => need.motifs.includes(m)))
    fail(
      'NO_MOTIF',
      `wants ${need.motifs.join('/') || 'nothing'}, shows ${candidate.motifs.join('/') || 'nothing'}`,
    );
  return failed;
}

/** Explainable score: one entry per factor with its points and the reason. */
export function scoreFor(need, candidate, usage = {}) {
  const factors = [];
  const add = (factor, points, note) =>
    factors.push({ factor, points: Math.round(points * 10) / 10, note });
  const matched = candidate.motifs.filter((m) => need.motifs.includes(m));
  add(
    'motif',
    need.motifs.length ? (WEIGHTS.motif * matched.length) / need.motifs.length : 0,
    matched.length ? `shows ${matched.join('+')}` : 'no wanted motif',
  );
  if (!need.place?.length) add('place', WEIGHTS.place / 2, 'no place wanted');
  else if (candidate.place.some((p) => need.place.includes(p)))
    add(
      'place',
      WEIGHTS.place,
      `in ${candidate.place.filter((p) => need.place.includes(p)).join('/')}`,
    );
  else if (candidate.place.includes('global')) add('place', WEIGHTS.place / 2, 'global view');
  else
    add(
      'place',
      0,
      `wants ${need.place.join('/')}, shows ${candidate.place.join('/') || 'unknown'}`,
    );
  if (!need.period) add('period', WEIGHTS.period / 2, 'no period wanted');
  else if (candidate.year === null) add('period', WEIGHTS.period / 3, 'year unknown');
  else {
    const off =
      candidate.year < need.period.from
        ? need.period.from - candidate.year
        : Math.max(0, candidate.year - need.period.to);
    add(
      'period',
      Math.max(0, WEIGHTS.period - off * 3),
      off ? `${candidate.year}, ${off} year(s) off` : `${candidate.year} fits`,
    );
  }
  const w = candidate.width ?? 0;
  add(
    'resolution',
    w >= 3840
      ? WEIGHTS.resolution
      : w >= 1920
        ? WEIGHTS.resolution * 0.8
        : w
          ? WEIGHTS.resolution * 0.3
          : 0,
    w ? `${w} px wide` : 'width unknown',
  );
  const r = candidate.rights;
  add(
    'licence',
    r.status === 'APPROVED'
      ? r.publicationAuthorized
        ? WEIGHTS.licence
        : WEIGHTS.licence * 0.6
      : 0,
    r.status === 'APPROVED'
      ? r.publicationAuthorized
        ? 'cleared for publication'
        : `approved, ${r.scope ?? 'no scope'}`
      : `rights ${r.status}`,
  );
  add(
    'quality',
    Math.max(0, WEIGHTS.quality - candidate.issues.length * 5 - (candidate.viewed ? 0 : 3)),
    candidate.issues.length
      ? candidate.issues.join('; ')
      : candidate.viewed
        ? 'viewed, no known issues'
        : 'not viewed',
  );
  const used = usage[candidate.id] ?? 0;
  if (used) add('repetition', -WEIGHTS.repetition * used, `already used ${used}×`);
  return { score: Math.round(factors.reduce((n, f) => n + f.points, 0) * 10) / 10, factors };
}

const covers = (approval, need, candidate, gate, purpose) =>
  approval.assetId === candidate.id &&
  (approval.needId === undefined || approval.needId === need.id) &&
  (approval.gates === '*' || approval.gates.includes(gate)) &&
  (approval.scope ?? 'private_test') === purpose;

/**
 * Ranks all candidates for one need and decides.
 * status: 'selected' (best candidate without open gates), 'needs_approval' (the best candidate has
 * open gates that an owner may approve; nothing is set), 'no_candidate' (nothing usable; fallback 051).
 */
export function selectAsset(need, candidates, options = {}) {
  const o = { ...RANKER_DEFAULTS, ...options };
  const approvals = o.approvals ?? [];
  const ranking = candidates
    .map((c) => {
      const gates = gatesFor(need, c, o).map((g) => {
        const approval = g.approvable
          ? approvals.find((a) => covers(a, need, c, g.gate, o.purpose))
          : undefined;
        return approval ? { ...g, approvedBy: approval.by, approvedAt: approval.at } : g;
      });
      const open = gates.filter((g) => !g.approvedBy);
      const { score, factors } = scoreFor(need, c, o.usage);
      return {
        assetId: c.id,
        score,
        eligible: open.length === 0,
        approvable: open.every((g) => g.approvable),
        gates,
        factors,
      };
    })
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        b.score - a.score ||
        a.assetId.localeCompare(b.assetId),
    );
  const best = ranking[0];
  const record = {
    needId: need.id,
    purpose: o.purpose,
    need: {
      motifs: need.motifs,
      place: need.place ?? [],
      period: need.period ?? null,
      seconds: need.seconds,
    },
  };
  if (best?.eligible) {
    const approvedGates = best.gates.filter((g) => g.approvedBy);
    return {
      ...record,
      status: 'selected',
      assetId: best.assetId,
      score: best.score,
      why: explain(best),
      ...(approvedGates.length ? { approvals: approvedGates } : {}),
      ranking,
    };
  }
  const proposal = ranking.filter((r) => r.approvable).sort((a, b) => b.score - a.score)[0];
  if (proposal) {
    return {
      ...record,
      status: 'needs_approval',
      assetId: null,
      proposal: proposal.assetId,
      openGates: proposal.gates.filter((g) => !g.approvedBy),
      why: explain(proposal),
      ranking,
    };
  }
  return {
    ...record,
    status: 'no_candidate',
    assetId: null,
    why: 'no candidate passes the gates; use the fallback hierarchy (051)',
    ranking,
  };
}

/** One line: the factors that carried the decision, strongest first. */
export function explain(entry) {
  return [...entry.factors]
    .sort((a, b) => b.points - a.points)
    .map((f) => `${f.factor} ${f.points > 0 ? '+' : ''}${f.points} (${f.note})`)
    .join(', ');
}

/** Selects for a list of needs in order; repetition counts carry over from shot to shot. */
export function selectAll(needs, candidates, options = {}) {
  const usage = { ...(options.usage ?? {}) };
  return needs.map((need) => {
    const result = selectAsset(need, candidates, { ...options, usage });
    if (result.assetId) usage[result.assetId] = (usage[result.assetId] ?? 0) + 1;
    return result;
  });
}

/**
 * Catalog items that pass every need-independent gate (rights, viewing, quality, resolution),
 * or whose failed gates are approved. Motif and length are checked per shot later.
 * Used by the 052 planner so it never plans an unreviewed or unsuitable clip.
 */
export function eligibleCatalog(catalog, candidates, options = {}) {
  const o = { ...RANKER_DEFAULTS, ...options };
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const items = [];
  const refused = [];
  for (const item of catalog.items) {
    const candidate = byId.get(item.id);
    if (!candidate) {
      refused.push({
        id: item.id,
        gates: [
          { gate: 'RIGHTS_UNREVIEWED', approvable: true, note: 'not in any rights manifest' },
        ],
      });
      continue;
    }
    const need = { id: '*', motifs: candidate.motifs, seconds: 0 };
    const open = gatesFor(need, candidate, o).filter(
      (g) =>
        !(
          g.approvable &&
          (o.approvals ?? []).some((a) => covers(a, need, candidate, g.gate, o.purpose))
        ),
    );
    if (open.length) refused.push({ id: item.id, gates: open });
    else items.push(item);
  }
  return { items, refused };
}
