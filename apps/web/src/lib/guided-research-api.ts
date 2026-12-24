import type { NextRequest } from 'next/server';
import { RESEARCH_TARGET_SECONDS, researchEstimate } from '@bluedotatlas/core/guided-wizard';
import { buildResearchBrief } from '@bluedotatlas/core/research-brief';
import {
  getProjectTopic,
  getTopicClusterByKey,
  latestSnapshotForOutline,
  listClaims,
  OutlineNoSnapshot,
  parseApiUuid,
  ProjectNotFound,
} from '@bluedotatlas/db/api';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';

/**
 * Roadmap 159 (DEC-181): GET /api/v1/projects/<id>/research — the research state of the
 * guided wizard: the chosen topic, how many facts exist, and how long a film the current
 * material carries, both live (all reviewed claims now) and in the latest frozen snapshot.
 */
export async function readGuidedResearchRoute(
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
    let selection;
    try {
      selection = await getProjectTopic(connection, id);
    } catch (error) {
      if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
      throw error;
    }
    const topic = selection.topicKey
      ? await getTopicClusterByKey(connection, selection.topicKey)
      : null;
    if (!topic)
      return result({
        targetSeconds: RESEARCH_TARGET_SECONDS,
        topic: null,
        claims: { total: 0, news: 0, background: 0 },
        live: null,
        snapshot: null,
      });
    const { claims, dataStand } = await listClaims(connection, { topicKey: topic.key });
    const live = researchEstimate(buildResearchBrief({ topic, claims, dataStand }));
    let snapshot = null;
    try {
      const s = await latestSnapshotForOutline(connection, id);
      snapshot = { version: s.snapshotVersion, ...researchEstimate(s.brief) };
    } catch (error) {
      if (!(error instanceof OutlineNoSnapshot)) throw error;
    }
    const background = claims.filter((c) => c.kind === 'context').length;
    return result({
      targetSeconds: RESEARCH_TARGET_SECONDS,
      topic: { key: topic.key, id: topic.id, label: topic.label },
      claims: { total: claims.length, news: claims.length - background, background },
      live,
      snapshot,
    });
  });
}

export function rejectGuidedResearchMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
