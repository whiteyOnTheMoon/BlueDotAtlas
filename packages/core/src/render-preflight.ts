/**
 * Roadmap 136: RenderPreflight. Before "Generate Video" every required item must pass: claims
 * (fact check 118), freshness (topic snapshot 095/133), script approval (120), rights (106),
 * file availability (103/105), TTS (129), image format, media coverage (scene plan 135) and
 * the render budget (061 benchmark, budget policy 016). A red required item blocks the render
 * with its reason; warnings are shown but do not block. Pure: the caller gathers the facts.
 */

export const RENDER_PREFLIGHT_VERSION = 'render-preflight-136-v1';

export const PREFLIGHT_KEYS = [
  'claims',
  'freshness',
  'script_approval',
  'rights',
  'files',
  'tts',
  'format',
  'coverage',
  'budget',
] as const;
export type PreflightKey = (typeof PREFLIGHT_KEYS)[number];

export const PREFLIGHT_LABEL: Record<PreflightKey, string> = {
  claims: 'Claims',
  freshness: 'Freshness',
  script_approval: 'Script approval',
  rights: 'Rights',
  files: 'File availability',
  tts: 'Narration (TTS)',
  format: 'Image format',
  coverage: 'Media coverage',
  budget: 'Render budget',
};

/** Studio step that fixes the item. */
const STEP: Record<PreflightKey, number> = {
  claims: 5,
  freshness: 3,
  script_approval: 5,
  rights: 4,
  files: 4,
  tts: 6,
  format: 4,
  coverage: 7,
  budget: 7,
};

/** 061 on the VPS: about 11.9 render minutes per film minute at 0.5 CPU; the job limit is 6 h. */
export const RENDER_BUDGET = {
  renderMinutesPerFilmMinute: 11.9,
  maxRenderMinutes: 360,
  /** Output is always 1920×1080; media below 1280×720 or below 1080p are warned (159). */
  minWidth: 1280,
  minHeight: 720,
  fullWidth: 1920,
  fullHeight: 1080,
  spendWarnShare: 0.8,
} as const;

export type PreflightFacts = {
  script: {
    exists: boolean;
    approved: boolean;
    reasons: string[];
    snapshotVersion: number | null;
  };
  factCheck: { openIssues: number; warnings: number } | null;
  snapshot: { latestVersion: number | null; liveChanged: boolean; changes: string[] };
  narration: { current: boolean; reasons: string[]; durationSeconds: number | null };
  scenePlan: {
    ready: boolean;
    scenes: number;
    gaps: number;
    saved: boolean;
    upToDate: boolean;
  } | null;
  /** Media of the saved scene plan with current rights, file and dimensions. */
  media: {
    id: string;
    title: string;
    kind: string;
    rights: string;
    file: 'ready' | 'pending' | 'missing';
    width: number | null;
    height: number | null;
  }[];
  spend: { monthEur: number; capEur: number };
};

export type PreflightItem = {
  key: PreflightKey;
  label: string;
  required: boolean;
  status: 'pass' | 'fail' | 'warn';
  reasons: string[];
  step: number;
};

export type RenderPreflight = {
  version: typeof RENDER_PREFLIGHT_VERSION;
  items: PreflightItem[];
  ready: boolean;
  blocking: number;
  warnings: number;
  estimate: { filmMinutes: number; renderMinutes: number } | null;
};

const r1 = (v: number) => Math.round(v * 10) / 10;
const names = (list: { title: string }[]) =>
  list
    .slice(0, 3)
    .map((m) => m.title)
    .join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');

export function renderPreflight(f: PreflightFacts): RenderPreflight {
  const items: PreflightItem[] = [];
  const add = (key: PreflightKey, fail: string[], warn: string[] = [], required = true) =>
    items.push({
      key,
      label: PREFLIGHT_LABEL[key],
      required,
      status: fail.length ? 'fail' : warn.length ? 'warn' : 'pass',
      reasons: fail.length ? fail : warn,
      step: STEP[key],
    });

  // Claims: the fact check of the latest script version has no open issue.
  if (!f.script.exists || !f.factCheck) add('claims', ['There is no script to check yet.']);
  else
    add(
      'claims',
      f.factCheck.openIssues
        ? [`${f.factCheck.openIssues} open fact-check issue(s) in the script.`]
        : [],
      f.factCheck.warnings
        ? [`${f.factCheck.warnings} fact-check warning(s) to keep in mind.`]
        : [],
    );

  // Freshness: the script rests on the latest snapshot; newer reports are a warning.
  const fresh: string[] = [];
  if (f.snapshot.latestVersion === null) fresh.push('No topic snapshot: select a topic in step 3.');
  else if (f.script.snapshotVersion !== null && f.script.snapshotVersion < f.snapshot.latestVersion)
    fresh.push(
      `The script is based on snapshot v${f.script.snapshotVersion}, but v${f.snapshot.latestVersion} is the current research state.`,
    );
  add(
    'freshness',
    fresh,
    f.snapshot.liveChanged
      ? [
          'The live topic changed since the snapshot (' +
            (f.snapshot.changes.slice(0, 2).join('; ') || 'changes') +
            '). The film shows the frozen state unless you accept the updates in step 3.',
        ]
      : [],
  );

  add(
    'script_approval',
    !f.script.exists
      ? ['There is no script yet.']
      : f.script.approved
        ? []
        : f.script.reasons.length
          ? f.script.reasons
          : ['The latest script version is not approved.'],
  );

  const plan = f.scenePlan;
  const media = plan?.saved ? f.media : [];
  const uncleared = media.filter((m) => m.rights !== 'approved');
  add(
    'rights',
    uncleared.length
      ? [
          `Project rights are not cleared for ${uncleared.length} medium/media: ${names(uncleared)}.`,
        ]
      : [],
  );

  const missing = media.filter((m) => m.file === 'missing');
  const pending = media.filter((m) => m.file === 'pending');
  add('files', [
    ...(missing.length
      ? [`${missing.length} file(s) are missing and must be fetched again: ${names(missing)}.`]
      : []),
    ...(pending.length
      ? [`${pending.length} file(s) are not in the media cache yet: ${names(pending)}.`]
      : []),
  ]);

  add(
    'tts',
    f.narration.current
      ? []
      : f.narration.reasons.length
        ? f.narration.reasons
        : ['There is no current approved narration.'],
  );

  const B = RENDER_BUDGET;
  const tooSmall = media.filter(
    (m) => m.width === null || m.height === null || m.width < B.minWidth || m.height < B.minHeight,
  );
  const below = media.filter(
    (m) => !tooSmall.includes(m) && (m.width! < B.fullWidth || m.height! < B.fullHeight),
  );
  const offAspect = media.filter(
    (m) => !tooSmall.includes(m) && Math.abs(m.width! / m.height! - 16 / 9) > 0.02,
  );
  // 159 (DEC-187): a small picture is a note, not a blocker; the film stays 1920×1080 and the
  // picture is upscaled (visibly softer). Replace it in step 5 if it matters.
  add(
    'format',
    [],
    [
      ...(tooSmall.length
        ? [
            `${tooSmall.length} medium/media below ${B.minWidth}×${B.minHeight} or without known size will look soft (upscaled to 1920×1080): ${names(tooSmall)}.`,
          ]
        : []),
      ...(below.length
        ? [`${below.length} medium/media below 1920×1080 will be upscaled: ${names(below)}.`]
        : []),
      ...(offAspect.length
        ? [
            `${offAspect.length} medium/media are not 16:9 and will be cropped: ${names(offAspect)}.`,
          ]
        : []),
    ],
  );

  add(
    'coverage',
    !plan
      ? ['There is no scene plan yet.']
      : !plan.ready
        ? [`The scene plan has ${plan.gaps} gap(s) in ${plan.scenes} scene(s).`]
        : !plan.saved
          ? ['The scene plan is ready but not saved: save it in step 7.']
          : !plan.upToDate
            ? ['The saved scene plan is out of date: save the current plan in step 7.']
            : [],
  );

  const filmMinutes = f.narration.durationSeconds ? f.narration.durationSeconds / 60 : null;
  const estimate =
    filmMinutes === null
      ? null
      : {
          filmMinutes: r1(filmMinutes),
          renderMinutes: Math.ceil(filmMinutes * B.renderMinutesPerFilmMinute),
        };
  const budgetFail: string[] = [];
  const budgetWarn: string[] = [];
  if (!estimate) budgetFail.push('No approved narration: the film length is unknown.');
  else if (estimate.renderMinutes > B.maxRenderMinutes)
    budgetFail.push(
      `Estimated render time ${estimate.renderMinutes} min exceeds the ${B.maxRenderMinutes} min limit.`,
    );
  if (f.spend.monthEur >= f.spend.capEur)
    budgetFail.push(
      `The monthly paid budget is used up (${f.spend.monthEur.toFixed(2)} of ${f.spend.capEur} EUR).`,
    );
  else if (f.spend.monthEur >= f.spend.capEur * B.spendWarnShare)
    budgetWarn.push(
      `${f.spend.monthEur.toFixed(2)} of ${f.spend.capEur} EUR of the monthly paid budget are used.`,
    );
  add('budget', budgetFail, budgetWarn);

  const blocking = items.filter((i) => i.required && i.status === 'fail').length;
  return {
    version: RENDER_PREFLIGHT_VERSION,
    items,
    ready: blocking === 0,
    blocking,
    warnings: items.filter((i) => i.status === 'warn').length,
    estimate,
  };
}
