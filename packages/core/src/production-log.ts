/**
 * Roadmap 139 (DEC-170): the production log of one project. It turns what the database already
 * records (audit events, LLM generations, narration takes, render jobs) into a traceable run:
 * per phase the first and last action, the number of actions, failures and paid cost, plus the
 * total wall time from "Create" to the first finished MP4. Pure; nothing is estimated.
 */
export const PRODUCTION_LOG_VERSION = 'production-log-139-v1';

export const phaseKeys = ['create', 'topic', 'media', 'script', 'voice', 'render'] as const;
export type PhaseKey = (typeof phaseKeys)[number];

export const PHASE_LABELS: Record<PhaseKey, string> = {
  create: 'Create',
  topic: 'Topic',
  media: 'Media',
  script: 'Script',
  voice: 'Voice',
  render: 'Render',
};

const AUDIT_PHASE: Record<string, PhaseKey> = {
  'project.created': 'create',
  'project.renamed': 'create',
  'project.brief_changed': 'create',
  'project.topic_selected': 'topic',
  'project.topic_snapshot': 'topic',
  'project.topic_cleared': 'topic',
  'project.facts_extracted': 'topic',
  'project.media_decision': 'media',
  'project.media_rights': 'media',
  'project.media_search': 'media',
  'project.scene_media_search': 'media',
  'project.media_selection': 'media',
  'project.media_coverage_fallback': 'media',
  'project.media_workflow_job': 'media',
  'project.outline_version': 'script',
  'project.script_version': 'script',
  'project.fact_review': 'script',
  'project.script_approval': 'script',
  'project.script_dependency': 'script',
  'project.pronunciations': 'voice',
  'project.voice_approval': 'voice',
  'project.scene_plan': 'render',
  'project.render_started': 'render',
};

const AUDIT_TEXT: Record<string, string> = {
  'project.created': 'Project created',
  'project.renamed': 'Project renamed',
  'project.brief_changed': 'Project brief changed',
  'project.topic_selected': 'Topic selected',
  'project.topic_snapshot': 'Topic snapshot frozen',
  'project.topic_cleared': 'Topic cleared',
  'project.facts_extracted': 'Facts extracted automatically',
  'project.media_decision': 'Media decision',
  'project.media_rights': 'Media rights confirmed',
  'project.media_search': 'Media search',
  'project.scene_media_search': 'Scene media search',
  'project.media_selection': 'Media selection saved',
  'project.media_coverage_fallback': 'Coverage fallback documented',
  'project.media_workflow_job': 'Media workflow job',
  'project.outline_version': 'Outline version',
  'project.script_version': 'Script version',
  'project.fact_review': 'Fact check reviewed',
  'project.script_approval': 'Script approval',
  'project.script_dependency': 'Work registered against the script',
  'project.pronunciations': 'Pronunciations changed',
  'project.voice_approval': 'Voice approval',
  'project.scene_plan': 'Scene plan saved',
  'project.render_started': 'Render queued',
  'project.lifecycle_moved': 'Lifecycle moved',
  'project.status_changed': 'Status changed',
};

export type AuditFact = { at: string; type: string; details: Record<string, unknown> };
export type LlmFact = {
  at: string;
  purpose: string;
  status: 'succeeded' | 'failed';
  errorCode: string | null;
  costEur: number;
  durationMs: number;
};
export type TakeFact = {
  id: string;
  at: string;
  finishedAt: string | null;
  status: string;
  errorCode: string | null;
  costEur: number;
  generated: number;
  reused: number;
  failed: number;
};
export type RenderFact = {
  id: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  status: string;
  errorCode: string | null;
  filmSeconds: number | null;
  sizeBytes?: number | null;
};

export type LogEntry = {
  at: string;
  phase: PhaseKey | 'lifecycle';
  text: string;
  outcome: 'ok' | 'failed' | 'info';
  costEur: number;
};

export type PhaseSummary = {
  key: PhaseKey;
  label: string;
  start: string | null;
  end: string | null;
  /** From the first to the last action of the phase (wall time, minutes). */
  minutes: number | null;
  actions: number;
  failures: number;
  costEur: number;
};

export type ProductionLog = {
  version: string;
  phases: PhaseSummary[];
  entries: LogEntry[];
  totals: {
    startedAt: string | null;
    /** First finished render (the MP4), or null. */
    finishedAt: string | null;
    /** Create → first MP4, minutes; null before the first MP4. */
    wallMinutes: number | null;
    renderMinutes: number | null;
    costEur: number;
    failures: number;
    llmCalls: number;
    takes: number;
    renders: number;
  };
  mp4: { renderId: string; filmSeconds: number | null; at: string } | null;
  complete: boolean;
};

const ms = (iso: string) => new Date(iso).getTime();
const minutes = (a: string, b: string) => Math.round(((ms(b) - ms(a)) / 60_000) * 10) / 10;
const round = (n: number) => Math.round(n * 10_000) / 10_000;

function auditEntry(e: AuditFact): LogEntry {
  const d = e.details;
  let text = AUDIT_TEXT[e.type] ?? e.type.replace(/^project\./, '').replace(/_/g, ' ');
  if (e.type === 'project.script_approval' || e.type === 'project.voice_approval')
    text += typeof d.decision === 'string' ? ': ' + d.decision : '';
  if (e.type === 'project.script_version' || e.type === 'project.outline_version')
    text += typeof d.version === 'number' ? ' v' + d.version : '';
  if (e.type === 'project.lifecycle_moved') text += typeof d.to === 'string' ? ' → ' + d.to : '';
  return {
    at: e.at,
    phase: AUDIT_PHASE[e.type] ?? 'lifecycle',
    text,
    outcome: 'info',
    costEur: 0,
  };
}

export function productionLog(input: {
  audit: AuditFact[];
  llm: LlmFact[];
  takes: TakeFact[];
  renders: RenderFact[];
}): ProductionLog {
  const entries: LogEntry[] = [
    ...input.audit.map(auditEntry),
    ...input.llm.map((g): LogEntry => ({
      at: g.at,
      // Fact extraction (139) is research for the topic; all other LLM work (outline, script,
      // visual intents, fact check) belongs to the script.
      phase: g.purpose === 'fact_extraction' ? 'topic' : 'script',
      text: `LLM ${g.purpose.replace(/_/g, ' ')} (${(g.durationMs / 1000).toFixed(1)} s)${g.errorCode ? ': ' + g.errorCode : ''}`,
      outcome: g.status === 'succeeded' ? 'ok' : 'failed',
      costEur: g.costEur,
    })),
    ...input.takes.flatMap((t): LogEntry[] => [
      {
        at: t.at,
        phase: 'voice',
        text: 'Narration take started',
        outcome: 'info',
        costEur: 0,
      },
      ...(t.finishedAt
        ? [
            {
              at: t.finishedAt,
              phase: 'voice' as const,
              text: `Narration take ${t.status}: ${t.generated} generated, ${t.reused} reused${t.failed ? `, ${t.failed} failed` : ''}${t.errorCode ? ' (' + t.errorCode + ')' : ''}`,
              outcome: t.status === 'succeeded' ? ('ok' as const) : ('failed' as const),
              costEur: t.costEur,
            },
          ]
        : []),
    ]),
    ...input.renders.flatMap((r): LogEntry[] => [
      ...(r.startedAt
        ? [
            {
              at: r.startedAt,
              phase: 'render' as const,
              text: 'Render started by the worker',
              outcome: 'info' as const,
              costEur: 0,
            },
          ]
        : []),
      ...(r.finishedAt
        ? [
            {
              at: r.finishedAt,
              phase: 'render' as const,
              text:
                r.status === 'succeeded'
                  ? `MP4 finished${r.filmSeconds ? ` (${r.filmSeconds.toFixed(1)} s film)` : ''}`
                  : `Render ${r.status}${r.errorCode ? ': ' + r.errorCode : ''}`,
              outcome:
                r.status === 'succeeded'
                  ? ('ok' as const)
                  : r.status === 'failed'
                    ? ('failed' as const)
                    : ('info' as const),
              costEur: 0,
            },
          ]
        : []),
    ]),
  ].sort((a, b) => ms(a.at) - ms(b.at) || a.text.localeCompare(b.text));

  const phases = phaseKeys.map((key): PhaseSummary => {
    const own = entries.filter((e) => e.phase === key);
    const start = own[0]?.at ?? null;
    const end = own.at(-1)?.at ?? null;
    return {
      key,
      label: PHASE_LABELS[key],
      start,
      end,
      minutes: start && end ? minutes(start, end) : null,
      actions: own.length,
      failures: own.filter((e) => e.outcome === 'failed').length,
      costEur: round(own.reduce((n, e) => n + e.costEur, 0)),
    };
  });
  const first = input.renders
    .filter((r) => r.status === 'succeeded' && r.finishedAt)
    .sort((a, b) => ms(a.finishedAt!) - ms(b.finishedAt!))[0];
  const startedAt = entries[0]?.at ?? null;
  const renderMinutes = first?.startedAt ? minutes(first.startedAt, first.finishedAt!) : null;
  return {
    version: PRODUCTION_LOG_VERSION,
    phases,
    entries,
    totals: {
      startedAt,
      finishedAt: first?.finishedAt ?? null,
      wallMinutes: startedAt && first ? minutes(startedAt, first.finishedAt!) : null,
      renderMinutes,
      costEur: round(entries.reduce((n, e) => n + e.costEur, 0)),
      failures: entries.filter((e) => e.outcome === 'failed').length,
      llmCalls: input.llm.length,
      takes: input.takes.length,
      renders: input.renders.length,
    },
    mp4: first
      ? { renderId: first.id, filmSeconds: first.filmSeconds, at: first.finishedAt! }
      : null,
    complete: !!first,
  };
}

/** Plain Markdown of the log (for docs/quality/full-wizard-gate.md and the operator). */
export function productionLogMarkdown(title: string, log: ProductionLog) {
  const fmt = (n: number | null) => (n === null ? '–' : String(n));
  const lines = [
    `### Production log: ${title}`,
    '',
    `- Started: ${log.totals.startedAt ?? '–'}`,
    `- First MP4: ${log.totals.finishedAt ?? '–'} (${fmt(log.totals.wallMinutes)} min from Create; render ${fmt(log.totals.renderMinutes)} min)`,
    `- Paid cost: ${log.totals.costEur.toFixed(4)} EUR · LLM calls ${log.totals.llmCalls} · takes ${log.totals.takes} · renders ${log.totals.renders} · failures ${log.totals.failures}`,
    '',
    '| Phase | Start | End | Minutes | Actions | Failures | Cost EUR |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...log.phases.map(
      (p) =>
        `| ${p.label} | ${p.start ?? '–'} | ${p.end ?? '–'} | ${fmt(p.minutes)} | ${p.actions} | ${p.failures} | ${p.costEur.toFixed(4)} |`,
    ),
  ];
  return lines.join('\n') + '\n';
}
