import type { NextRequest } from 'next/server';
import { renderPreflight, type PreflightFacts } from '@bluedotatlas/core/render-preflight';
import type { ScenePlan } from '@bluedotatlas/core/scene-director';
import {
  getTopicSnapshots,
  monthAiSpendEur,
  parseApiUuid,
  preflightMedia,
  ProjectNotFound,
  scriptApprovalState,
  SceneSearchNotReady,
} from '@bluedotatlas/db/api';
import { monthlyCapFromEnv } from '@bluedotatlas/providers/llm';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import type { Connection } from './media-workflow-api';
import { currentScenePlan, narrationInput } from './scene-director-api';
import { approvalBlockersFor, factCheckFor } from './script-api';

/**
 * Roadmap 136 (DEC-167): RenderPreflight. GET gathers the facts of the project (fact check,
 * snapshots, script and voice approval, saved scene plan with its media, paid spend) and returns
 * the checklist. Any failing required item blocks "Generate Video"; the render start (137)
 * runs the same check on the server.
 */
export async function preflightFacts(connection: Connection, id: string): Promise<PreflightFacts> {
  const script = await scriptApprovalState(connection, id);
  const checked = script.latest ? await factCheckFor(connection, id).catch(() => null) : null;
  const blockers = script.latest
    ? ((await approvalBlockersFor(connection, id).catch(() => null)) ?? [])
    : [];
  const snapshots = await getTopicSnapshots(connection, id);
  const { narration, reasons } = await narrationInput(connection, id);
  let scenePlan: PreflightFacts['scenePlan'] = null;
  let assetIds: string[] = [];
  try {
    const current = await currentScenePlan(connection, id);
    scenePlan = {
      ready: current.plan.ready,
      scenes: current.plan.summary.scenes,
      gaps: current.plan.summary.gaps,
      saved: !!current.saved.latest,
      upToDate: current.upToDate,
    };
    const saved = current.saved.latest?.plan as ScenePlan | undefined;
    assetIds = (saved?.scenes ?? []).flatMap((s) =>
      s.medium?.type === 'media' ? s.medium.assetIds : [],
    );
  } catch (error) {
    if (!(error instanceof SceneSearchNotReady)) throw error;
  }
  return {
    script: {
      exists: !!script.latest,
      approved: script.approval?.approved ?? false,
      reasons: script.approval?.approved
        ? []
        : blockers.length
          ? blockers
          : script.approval?.staleSince
            ? [
                `The approval is for version ${script.approval.staleSince}; approve the latest version.`,
              ]
            : [],
      snapshotVersion: checked?.latest.snapshotVersion ?? null,
    },
    factCheck: checked
      ? { openIssues: checked.report.summary.openIssues, warnings: checked.report.summary.warnings }
      : null,
    snapshot: {
      latestVersion: snapshots.latest?.version ?? null,
      liveChanged: snapshots.updates?.changed ?? false,
      changes: (snapshots.updates?.changes ?? []).map((c) => c.text),
    },
    narration: {
      current: !!narration,
      reasons,
      durationSeconds: narration?.durationSeconds ?? null,
    },
    scenePlan,
    media: await preflightMedia(connection, id, assetIds),
    spend: {
      monthEur: await monthAiSpendEur(connection, new Date()),
      capEur: monthlyCapFromEnv(process.env),
    },
  };
}

export async function getRenderPreflightRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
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
      return result(renderPreflight(await preflightFacts(connection, id)));
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
  });
}

export function rejectRenderPreflightMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
