import type { NextRequest } from 'next/server';
import {
  changeImpact,
  changeKinds,
  evaluateDependencies,
  type ArtifactKey,
  type DependencyFacts,
  type DependencyReport,
} from '@bluedotatlas/core/dependency-graph';
import {
  getMediaSelection,
  getResearchHandoff,
  getSavedScenePlans,
  listNarrationTakes,
  listStudioRenders,
  parseApiUuid,
  ProjectNotFound,
  scriptApprovalState,
  SceneSearchNotReady,
  voiceApprovalState,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import type { Connection } from './media-workflow-api';
import { currentScenePlan, narrationInput } from './scene-director-api';

/**
 * Roadmap 138 (DEC-169): the dependency state of a project. GET reads the real facts of every
 * artifact (topic snapshot, outline, script and its approval, narration take and approval, media
 * selection, saved scene plan, latest finished render), evaluates the dependency graph and adds,
 * per change kind, what it would invalidate and which paid regeneration that means.
 */
export type RenderInputs = {
  scenePlanVersion: number;
  planHash: string;
  scriptVersion: number;
  takeId: string;
  timingHash: string;
};

/** Why a finished render no longer matches the current inputs; empty when it is current. */
export function renderMismatch(
  manifest: RenderInputs,
  current: {
    saved: { version: number; planHash: string } | null;
    planUpToDate: boolean;
    narration: { takeId: string; timingHash: string } | null;
    approvedScriptVersion: number | null;
  },
) {
  const reasons: string[] = [];
  if (!current.saved)
    reasons.push(
      `Rendered from scene plan v${manifest.scenePlanVersion}; there is no saved scene plan now.`,
    );
  else if (!current.planUpToDate)
    reasons.push(
      `Rendered from scene plan v${manifest.scenePlanVersion}; the scene plan has changed since and is not saved in its current form.`,
    );
  else if (
    current.saved.version !== manifest.scenePlanVersion ||
    current.saved.planHash !== manifest.planHash
  )
    reasons.push(
      `Rendered from scene plan v${manifest.scenePlanVersion}; the current saved plan is v${current.saved.version}.`,
    );
  if (
    !current.narration ||
    current.narration.takeId !== manifest.takeId ||
    current.narration.timingHash !== manifest.timingHash
  )
    reasons.push('Rendered with a narration that is no longer the approved one.');
  if (current.approvedScriptVersion !== manifest.scriptVersion)
    reasons.push(
      `Rendered from script v${manifest.scriptVersion}; the approved script is ${current.approvedScriptVersion === null ? 'missing' : 'v' + current.approvedScriptVersion}.`,
    );
  return reasons;
}

/** The current render inputs of the project (what a render made now would use). */
export async function currentRenderInputs(connection: Connection, id: string) {
  const script = await scriptApprovalState(connection, id);
  const { narration } = await narrationInput(connection, id);
  let saved: { version: number; planHash: string } | null = null;
  let planUpToDate = false;
  try {
    const plan = await currentScenePlan(connection, id);
    saved = plan.saved.latest
      ? { version: plan.saved.latest.version, planHash: plan.saved.latest.planHash }
      : null;
    planUpToDate = plan.upToDate;
  } catch (error) {
    if (!(error instanceof SceneSearchNotReady)) throw error;
    // No plan can be built now (e.g. the script lost its approval); the saved one is outdated.
    const latest = (await getSavedScenePlans(connection, id)).latest;
    saved = latest ? { version: latest.version, planHash: latest.planHash } : null;
  }
  return {
    saved,
    planUpToDate,
    narration,
    approvedScriptVersion:
      script.approval?.approved && script.latest ? script.latest.version : null,
  };
}

const created = async (
  connection: Connection,
  table: 'script_outlines' | 'script_versions',
  id: string,
) =>
  (
    await connection.pool.query<{ version: number; created_at: Date }>(
      `SELECT version, created_at FROM ${table} WHERE project_id = $1::uuid
       ORDER BY version DESC LIMIT 1`,
      [id],
    )
  ).rows[0] ?? null;

export async function dependencyFacts(
  connection: Connection,
  id: string,
): Promise<DependencyFacts> {
  const handoff = await getResearchHandoff(connection, id); // throws ProjectNotFound
  const script = await scriptApprovalState(connection, id);
  const outlineRow = await created(connection, 'script_outlines', id);
  const scriptRow = await created(connection, 'script_versions', id);
  const binding = (state: string) =>
    state === 'current'
      ? []
      : state === 'other_topic'
        ? ['Built on a snapshot of a topic that is no longer selected.']
        : ['Built on an older topic snapshot; the research was updated since.'];

  const takes = (await listNarrationTakes(connection, id)).filter((t) => t.status === 'succeeded');
  const take = takes[0] ?? null;
  const voiceDep = take
    ? script.dependencies.find((d) => d.kind === 'voice' && d.refId === 'take-' + take.id)
    : null;
  const voice = await voiceApprovalState(connection, id);
  const { narration, reasons: narrationReasons } = await narrationInput(connection, id);

  const selection = await getMediaSelection(connection, id);
  const missingMedia =
    selection.available && selection.run
      ? selection.scenes.reduce((n, s) => n + s.missing.length, 0)
      : 0;
  // Scenes may be covered by documented fallbacks (109) instead of selected media.
  const fallbacks = Number(
    (
      await connection.pool.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM media_coverage_fallbacks WHERE project_id = $1::uuid',
        [id],
      )
    ).rows[0]?.n ?? 0,
  );
  const hasRun = selection.available && selection.run !== null;

  let plan: Awaited<ReturnType<typeof currentScenePlan>> | null = null;
  try {
    plan = await currentScenePlan(connection, id);
  } catch (error) {
    if (!(error instanceof SceneSearchNotReady)) throw error;
  }
  // A saved plan stays visible (as out of date) even when no plan can be built right now.
  const savedPlan = plan ? plan.saved.latest : (await getSavedScenePlans(connection, id)).latest;
  const inputs = await currentRenderInputs(connection, id);
  const render = (await listStudioRenders(connection, id)).find((j) => j.status === 'succeeded');
  const renderReasons = render ? renderMismatch(render.manifest, inputs) : [];

  const facts: DependencyFacts = {
    topic: {
      exists: handoff.snapshot !== null,
      matchesInputs: true,
      version: handoff.snapshot ? 'v' + handoff.snapshot.version : null,
    },
    outline: {
      exists: handoff.binding.outline.version !== null,
      matchesInputs: handoff.binding.outline.state === 'current',
      reasons: binding(handoff.binding.outline.state),
      version: outlineRow ? 'v' + outlineRow.version : null,
    },
    script: (() => {
      const reasons = binding(handoff.binding.script.state);
      if (
        outlineRow &&
        scriptRow &&
        new Date(outlineRow.created_at) > new Date(scriptRow.created_at)
      )
        reasons.push(`The outline changed (v${outlineRow.version}) after this script was written.`);
      return {
        exists: !!scriptRow,
        matchesInputs: reasons.length === 0,
        reasons,
        version: scriptRow ? 'v' + scriptRow.version : null,
      };
    })(),
    script_approval: {
      exists: !!script.approval?.record && script.approval.record.decision === 'approved',
      matchesInputs: script.approval?.approved ?? false,
      reasons: script.approval?.staleSince
        ? [
            `The approval is for script v${script.approval.staleSince}; v${script.latest?.version} is not approved.`,
          ]
        : [],
      version: script.approval?.record ? 'v' + script.approval.record.scriptVersion : null,
    },
    voice: {
      exists: !!take,
      matchesInputs: voiceDep?.status === 'current',
      reasons: voiceDep
        ? voiceDep.reasons
        : ['The take was not made from the approved script version.'],
      version: take ? 'take ' + take.id.slice(0, 8) : null,
    },
    voice_approval: {
      exists: voice.status !== 'none',
      matchesInputs: voice.status === 'current' && narration !== null,
      reasons: voice.status === 'current' ? narrationReasons : voice.reasons,
      version: voice.approval ? 'v' + voice.approval.version : null,
    },
    media: {
      exists: hasRun || fallbacks > 0,
      matchesInputs: !(selection.available && selection.stale) && missingMedia === 0,
      reasons: [
        ...(selection.available && selection.stale
          ? ['The media selection was made for another script version.']
          : []),
        ...(missingMedia ? [`${missingMedia} assigned medium/media are no longer approved.`] : []),
      ],
      version:
        selection.available && selection.run
          ? 'v' + selection.run.version
          : fallbacks
            ? `${fallbacks} fallback(s)`
            : null,
    },
    scene_plan: {
      exists: !!savedPlan,
      matchesInputs: plan?.upToDate ?? false,
      reasons:
        savedPlan && !plan?.upToDate
          ? [
              plan
                ? 'The saved scene plan is not the current one.'
                : 'No scene plan can be built from the current script yet.',
            ]
          : [],
      version: savedPlan ? 'v' + savedPlan.version : null,
    },
    render: {
      exists: !!render,
      matchesInputs: renderReasons.length === 0,
      reasons: renderReasons,
      version: render ? 'render ' + render.id.slice(0, 8) : null,
    },
  };
  return facts;
}

/** Report plus, per change kind, what it would invalidate among the artifacts that exist. */
export function dependencyView(facts: DependencyFacts, report: DependencyReport) {
  const exists = (k: ArtifactKey) => facts[k].exists;
  return {
    ...report,
    changes: changeKinds.map((kind) => {
      const impact = changeImpact(kind);
      const affected = impact.invalidates.filter(exists);
      return {
        ...impact,
        affected,
        // Warn only when something that exists would have to be made again.
        warning: affected.length ? impact.warning : null,
      };
    }),
  };
}

export async function getDependenciesRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  let id: string;
  try {
    id = parseApiUuid((await params).id);
  } catch {
    return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  }
  return databaseAction(async (connection) => {
    try {
      const facts = await dependencyFacts(connection, id);
      return result(dependencyView(facts, evaluateDependencies(facts)));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
  });
}

export function rejectDependenciesMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
