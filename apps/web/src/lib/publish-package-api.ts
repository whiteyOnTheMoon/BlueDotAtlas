import { NextResponse, type NextRequest } from 'next/server';
import { INTRO_SECONDS } from '@bluedotatlas/core/studio-render';
import {
  buildPublishPackage,
  composeDescription,
  packageIssues,
  PUBLISH_PACKAGE_VERSION,
  type PackageInput,
} from '@bluedotatlas/core/publish-package';
import {
  getPublishPackage,
  getScriptVersion,
  getThumbnail,
  latestFinishedRender,
  listProjectMediaRights,
  parseApiUuid,
  ProjectNotFound,
  PublishPackageConflict,
  PublishPackageInvalid,
  savePublishPackage,
  saveThumbnail,
  scenePlanVersion,
  snapshotBrief,
} from '@bluedotatlas/db/api';
import { sameOrigin } from './admin-auth';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';
import { youtubeUploadState } from './youtube-api';

/**
 * Roadmap 141 (DEC-188): wizard step 8, the publish package of the newest finished render.
 * GET returns the proposal built from the film (title, summary, chapters, sources, credits,
 * tags, description) next to the newest saved version. POST saves the edited texts as a new
 * version, or approves them (needs a thumbnail). The thumbnail is a 1280×720 JPEG made in the
 * browser from a frame of the film and the approved template; it is stored with the render.
 * Nothing here uploads or publishes anything.
 */
type Connection = Parameters<Parameters<typeof databaseAction>[0]>[0];

const uuid = (raw: string) => {
  try {
    return parseApiUuid(raw);
  } catch {
    return null;
  }
};

function known(error: unknown) {
  if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
  if (error instanceof PublishPackageConflict)
    return problem(409, 'package_conflict', error.message);
  if (error instanceof PublishPackageInvalid) return problem(409, 'package_invalid', error.message);
  return null;
}

type PlanScene = {
  sectionId: string;
  start: number | null;
  end: number | null;
  medium: { type: string; assetIds?: string[] } | null;
};

/** Everything the film contains, gathered for the package builder. */
async function packageFacts(connection: Connection, projectId: string) {
  const render = await latestFinishedRender(connection, projectId);
  if (!render) return null;
  const [script, plan, rights] = await Promise.all([
    getScriptVersion(connection, projectId, render.scriptVersion),
    scenePlanVersion(connection, projectId, render.scenePlanVersion),
    listProjectMediaRights(connection, projectId),
  ]);
  if (!script || !plan) return null;
  const brief = await snapshotBrief(connection, projectId, script.snapshotVersion);
  const doc = script.document;
  const scenes = ((plan.scenes as PlanScene[] | undefined) ?? []).map((s) => ({
    sectionId: s.sectionId,
    // DEC-190: the film opens with the brand intro; chapters follow the picture.
    start: s.start === null ? null : s.start + INTRO_SECONDS,
    end: s.end === null ? null : s.end + INTRO_SECONDS,
    assetIds: s.medium?.type === 'media' ? (s.medium.assetIds ?? []) : [],
  }));
  const input: PackageInput = {
    title: doc.title,
    sections: doc.sections.map((s) => ({
      id: s.id,
      title: s.title,
      texts: s.segments.map((g) => g.text),
    })),
    citedClaimIds: doc.sections.flatMap((s) =>
      s.segments.flatMap((g) => g.sourceRefs.map((r) => r.claimId)),
    ),
    scenes,
    durationSeconds:
      render.durationMs !== null
        ? render.durationMs / 1000
        : Number((plan.durationSeconds as number | null) ?? 0),
    sources: (brief?.sources ?? []).map((s) => ({
      publisher: s.publisher,
      url: s.url,
      claimIds: s.claimIds,
    })),
    media: rights.items.map((i) => ({
      id: i.asset.id,
      title: i.asset.title,
      provider: i.asset.provider,
      originUrl: i.asset.originUrl,
      creator: i.asset.creator,
      credit: i.effective.credit,
      licenseName: i.asset.license?.licenseName ?? null,
      licenseUrl: i.asset.license?.licenseUrl ?? null,
    })),
    topic: {
      places: brief?.topic.places ?? [],
      categoryLabel: brief?.topic.categoryLabel ?? null,
    },
    dataAsOf: null,
  };
  const draft = buildPublishPackage(input);
  return { render, draft, description: composeDescription(draft) };
}

const thumbUrl = (projectId: string, id: string | null) =>
  id ? `/api/v1/projects/${projectId}/publish/thumbnail/${id}` : null;

export async function readPublishRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const id = uuid((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction(async (connection) => {
    try {
      const facts = await packageFacts(connection, id);
      const saved = await getPublishPackage(connection, id);
      if (!facts) return result({ version: PUBLISH_PACKAGE_VERSION, render: null, saved });
      const current = saved?.renderJobId === facts.render.jobId ? saved : null;
      const texts = current ?? {
        title: facts.draft.title,
        description: facts.description,
        tags: facts.draft.tags,
      };
      return result({
        version: PUBLISH_PACKAGE_VERSION,
        render: {
          ...facts.render,
          mediaUrl: `/api/v1/videos/${facts.render.videoId}/file`,
          downloadUrl: `/api/v1/videos/${facts.render.videoId}/file?download=1`,
        },
        proposal: { ...facts.draft, description: facts.description },
        saved: saved
          ? { ...saved, thumbnailUrl: thumbUrl(id, saved.thumbnailId), current: !!current }
          : null,
        issues: packageIssues(texts),
        youtube: await youtubeUploadState(connection, id),
      });
    } catch (error) {
      const response = known(error);
      if (response) return response;
      throw error;
    }
  });
}

const TEXT_FIELDS = ['title', 'description', 'tags', 'thumbnailId', 'approve', 'expectedVersion'];

export async function savePublishRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter((k) => !TEXT_FIELDS.includes(k));
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  const { title, description, tags, thumbnailId, approve, expectedVersion } = json;
  if (typeof title !== 'string') return problem(400, 'invalid_input', 'title is text', 'title');
  if (typeof description !== 'string')
    return problem(400, 'invalid_input', 'description is text', 'description');
  if (
    !Array.isArray(tags) ||
    tags.length > 60 ||
    tags.some((t) => typeof t !== 'string' || !t.trim())
  )
    return problem(400, 'invalid_input', 'tags must be a list of words', 'tags');
  if (thumbnailId !== null && thumbnailId !== undefined && !uuid(String(thumbnailId)))
    return problem(400, 'invalid_input', 'Invalid thumbnail', 'thumbnailId');
  if (approve !== undefined && typeof approve !== 'boolean')
    return problem(400, 'invalid_input', 'approve must be true or false', 'approve');
  if (!Number.isInteger(expectedVersion) || (expectedVersion as number) < 0)
    return problem(400, 'invalid_input', 'expectedVersion must be a version', 'expectedVersion');
  const id = uuid((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const texts = {
    title: title.trim(),
    description: description.trim(),
    tags: [...new Set((tags as string[]).map((t) => t.trim()))],
  };
  const issues = packageIssues(texts);
  if (issues.length)
    return problem(400, 'package_limits', issues.map((i) => i.message).join(' '), issues[0]!.field);
  return databaseAction(async (connection) => {
    try {
      const facts = await packageFacts(connection, id);
      if (!facts) return problem(409, 'no_render', 'There is no finished render to publish yet');
      const saved = await savePublishPackage(connection, id, {
        renderJobId: facts.render.jobId,
        ...texts,
        parts: { version: PUBLISH_PACKAGE_VERSION, ...facts.draft },
        thumbnailId: (thumbnailId as string | null | undefined) ?? null,
        status: approve ? 'approved' : 'draft',
        expectedVersion: expectedVersion as number,
      });
      return result(
        { saved: { ...saved, thumbnailUrl: thumbUrl(id, saved.thumbnailId), current: true } },
        201,
      );
    } catch (error) {
      const response = known(error);
      if (response) return response;
      throw error;
    }
  });
}

const MAX_THUMB = 2 * 1024 * 1024;

export async function uploadThumbnailRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (!sameOrigin(request)) return problem(403, 'forbidden_origin', 'Same-origin request required');
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  if (!/^image\/jpeg(?:\s*;|$)/i.test(request.headers.get('content-type') ?? ''))
    return problem(415, 'unsupported_media_type', 'Content-Type image/jpeg required');
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_THUMB) return problem(413, 'body_too_large', 'The thumbnail exceeds 2 MB');
  const id = uuid((await params).id);
  if (!id) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > MAX_THUMB) return problem(413, 'body_too_large', 'The thumbnail exceeds 2 MB');
  return databaseAction(async (connection) => {
    try {
      const render = await latestFinishedRender(connection, id);
      if (!render) return problem(409, 'no_render', 'There is no finished render yet');
      const saved = await saveThumbnail(connection, id, render.jobId, bytes);
      return result({ ...saved, url: thumbUrl(id, saved.id) }, 201);
    } catch (error) {
      const response = known(error);
      if (response) return response;
      throw error;
    }
  });
}

export async function readThumbnailRoute(
  request: NextRequest,
  params: Promise<{ id: string; thumbId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const p = await params;
  const id = uuid(p.id);
  const thumbId = uuid(p.thumbId);
  if (!id || !thumbId) return problem(400, 'invalid_input', 'Invalid identifier', 'id');
  return databaseAction(async (connection) => {
    const row = await getThumbnail(connection, id, thumbId);
    if (!row) return problem(404, 'not_found', 'Resource not found');
    return new NextResponse(new Uint8Array(row.jpeg), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=31536000, immutable',
        ETag: `"${row.sha256}"`,
        'Content-Disposition': `inline; filename="thumbnail-${thumbId.slice(0, 8)}.jpg"`,
      },
    });
  });
}

export function rejectPublishMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}
export function rejectThumbnailMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
export function rejectThumbnailFileMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
