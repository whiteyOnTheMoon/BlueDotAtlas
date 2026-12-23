import type { NextRequest, NextResponse } from 'next/server';
import {
  recordScriptApproval,
  recordScriptDependency,
  ScriptApprovalInvalid,
  ScriptApprovalNotReady,
  scriptApprovalState,
  FactReviewInvalid,
  getOutline,
  getScriptVersion,
  listFactReviews,
  recordFactReview,
  llmGenerationStore,
  OutlineNoSnapshot,
  snapshotBrief,
  listScriptVersions,
  parseApiUuid,
  ProjectNotFound,
  saveScriptVersion,
  ScriptGenerationMissing,
  ScriptInvalid,
  ScriptSnapshotMismatch,
  ScriptApprovalViolation,
  ScriptVersionConflict,
} from '@bluedotatlas/db/api';
import {
  checkNarration,
  draftPromptInput,
  expandPromptInput,
  shortSections,
  SCRIPT_EXPAND_PROMPT,
  markForRevision,
  SCRIPT_DRAFT_PROMPT,
  scriptFromModel,
} from '@bluedotatlas/core/narration';
import { factCheckScript, factReviewDecisions } from '@bluedotatlas/core/fact-check';
import { estimateScriptDuration } from '@bluedotatlas/core/script-duration';
import {
  applyScriptEdit,
  approvedSections,
  type ScriptEditOp,
} from '@bluedotatlas/core/script-editor';
import { ScriptEditError } from '@bluedotatlas/core/script-model';
import { scriptApprovalBlockers, scriptDependencyKinds } from '@bluedotatlas/core/script-approval';
import { applyVisualIntents, visualIntentsReport } from '@bluedotatlas/core/visual-intents';
import {
  definePrompt,
  llmAdapterFromEnv,
  LlmError,
  monthlyCapFromEnv,
  runGeneration,
} from '@bluedotatlas/providers/llm';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 112: script versions (`script.v1`) of a project. GET returns the latest version
 * with the version list; GET …/versions/<n> reads one version; POST saves the next version
 * and needs the version the edit was based on (`parentVersion`, null for the first).
 */
const ORIGINS = ['manual', 'generated', 'edited', 'regenerated'] as const;
const draftPrompt = definePrompt(SCRIPT_DRAFT_PROMPT);
const expandPrompt = definePrompt(SCRIPT_EXPAND_PROMPT);

type Connection = Parameters<Parameters<typeof databaseAction>[0]>[0];

/** Roadmap 115: the narration check of a script against its snapshot brief and outline. */
async function narrationCheckFor(
  connection: Connection,
  projectId: string,
  version: Awaited<ReturnType<typeof getScriptVersion>>,
) {
  if (!version) return null;
  const brief = await snapshotBrief(connection, projectId, version.snapshotVersion);
  if (!brief) return null;
  const outline = await getOutline(connection, projectId);
  return checkNarration(version.document, brief, outline?.outline ?? null);
}

async function ids(params: Promise<{ id: string; version?: string }>) {
  const raw = await params;
  let id: string;
  try {
    id = parseApiUuid(raw.id);
  } catch {
    return null;
  }
  if (raw.version === undefined) return { id, version: null };
  if (!/^[1-9]\d{0,5}$/.test(raw.version)) return null;
  return { id, version: Number(raw.version) };
}

function failure(error: unknown) {
  if (error instanceof ProjectNotFound) return problem(404, 'not_found', 'Resource not found');
  if (error instanceof ScriptInvalid)
    return problem(400, 'invalid_script', error.errors.slice(0, 5).join('; '), 'document');
  if (error instanceof ScriptGenerationMissing)
    return problem(409, 'generation_missing', error.message, 'generationId');
  if (error instanceof ScriptSnapshotMismatch)
    return problem(409, 'snapshot_mismatch', error.message, 'document.basedOn');
  if (error instanceof OutlineNoSnapshot) return problem(409, 'no_snapshot', error.message);
  if (error instanceof FactReviewInvalid)
    return problem(400, 'invalid_review', error.message, 'decision');
  if (error instanceof LlmError) {
    const status = ['disabled', 'not_configured'].includes(error.code)
      ? 409
      : ['approval_required', 'budget_exceeded'].includes(error.code)
        ? 402
        : 502;
    return problem(status, 'llm_' + error.code, error.message);
  }
  if (error instanceof ScriptApprovalInvalid)
    return problem(400, 'invalid_input', error.message, 'body');
  if (error instanceof ScriptApprovalNotReady)
    return problem(
      409,
      'not_ready',
      error.message + (error.blockers.length ? ': ' + error.blockers.join('; ') : ''),
    );
  if (error instanceof ScriptApprovalViolation)
    return problem(409, 'approved_section_protected', error.message, 'sections');
  if (error instanceof ScriptEditError)
    return error.code === 'segment_not_found'
      ? problem(404, 'not_found', error.message)
      : problem(400, 'invalid_script', error.message, 'text');
  if (error instanceof ScriptVersionConflict)
    return problem(
      409,
      'version_conflict',
      `A newer script version exists (latest: ${error.latestVersion ?? 'none'}); reload before saving`,
      'parentVersion',
    );
  return null;
}

const guarded = async (run: () => Promise<NextResponse>): Promise<NextResponse> => {
  try {
    return await run();
  } catch (error) {
    const known = failure(error);
    if (known) return known;
    throw error;
  }
};

export async function readScriptRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const latest = await getScriptVersion(connection, parsed.id);
      const outline = latest ? await getOutline(connection, parsed.id) : null;
      return result({
        latest,
        check: await narrationCheckFor(connection, parsed.id, latest),
        versions: await listScriptVersions(connection, parsed.id),
        // 139 (DEC-179): scenes well below their word budget; they can be expanded.
        short: latest && outline ? shortSections(latest.document, outline.outline) : [],
      });
    }),
  );
}

export async function readScriptVersionRoute(
  request: NextRequest,
  params: Promise<{ id: string; version: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed || parsed.version === null)
    return problem(400, 'invalid_input', 'Invalid project or version', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const version = await getScriptVersion(connection, parsed.id, parsed.version!);
      return version ? result(version) : problem(404, 'not_found', 'Resource not found');
    }),
  );
}

export async function saveScriptRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['document', 'parentVersion', 'origin', 'note', 'generationId'].includes(k),
  );
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  const parent = json.parentVersion;
  if (!(parent === null || (Number.isInteger(parent) && (parent as number) > 0)))
    return problem(
      400,
      'invalid_input',
      'parentVersion must be null or a version',
      'parentVersion',
    );
  const origin = json.origin ?? 'manual';
  if (!ORIGINS.includes(origin as (typeof ORIGINS)[number]))
    return problem(400, 'invalid_input', 'Unknown origin', 'origin');
  if (json.note !== undefined && (typeof json.note !== 'string' || json.note.length > 500))
    return problem(400, 'invalid_input', 'note must be text up to 500 characters', 'note');
  let generationId: string | null = null;
  if (json.generationId !== undefined && json.generationId !== null) {
    try {
      generationId = parseApiUuid(String(json.generationId));
    } catch {
      return problem(400, 'invalid_input', 'generationId must be an id', 'generationId');
    }
  }
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const saved = await saveScriptVersion(connection, parsed.id, {
        document: json.document,
        parentVersion: parent as number | null,
        origin: origin as (typeof ORIGINS)[number],
        ...(typeof json.note === 'string' ? { note: json.note } : {}),
        generationId,
      });
      return result(saved, saved.created ? 201 : 200);
    }),
  );
}

/**
 * Roadmap 115: writes the narration from the latest checked outline with the configured LLM.
 * The draft is checked against the cited claims; sections with invented or misattributed
 * facts are saved as `needs_review` and listed for revision.
 */
export async function generateScriptRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter((k) => !['parentVersion', 'approvedMaxEur'].includes(k));
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  const parent = json.parentVersion;
  if (!(parent === null || (Number.isInteger(parent) && (parent as number) > 0)))
    return problem(
      400,
      'invalid_input',
      'parentVersion must be null or a version',
      'parentVersion',
    );
  const approved = json.approvedMaxEur;
  if (
    approved !== undefined &&
    !(typeof approved === 'number' && Number.isFinite(approved) && approved > 0 && approved <= 25)
  )
    return problem(400, 'invalid_input', 'approvedMaxEur must be 0–25', 'approvedMaxEur');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const outline = await getOutline(connection, parsed.id);
      if (!outline) return problem(409, 'no_outline', 'Create and check an outline first (114)');
      if (!outline.checkOk || !outline.check?.ok)
        return problem(
          409,
          'outline_not_checked',
          'The latest outline has open issues; fix them before writing the script',
        );
      const current = await getScriptVersion(connection, parsed.id);
      if (current && approvedSections(current.document).length)
        return problem(
          409,
          'approved_sections_exist',
          'Approved sections exist; regenerate single sections or reopen them first (119)',
        );
      const brief = await snapshotBrief(connection, parsed.id, outline.snapshotVersion);
      if (!brief) throw new OutlineNoSnapshot();
      const { id: generationId, record } = await runGeneration({
        adapter: llmAdapterFromEnv(process.env),
        prompt: draftPrompt,
        input: draftPromptInput(outline.outline, brief),
        store: llmGenerationStore(connection),
        purpose: 'script_draft',
        projectId: parsed.id,
        monthlyCapEur: monthlyCapFromEnv(process.env),
        ...(typeof approved === 'number' ? { approvedMaxEur: approved } : {}),
      });
      const draft = scriptFromModel(record.output ?? '', outline.outline, brief);
      if (!draft.ok)
        return problem(
          422,
          'model_output_invalid',
          `The model answer is not a valid script draft (generation ${generationId}): ${draft.errors.slice(0, 3).join('; ')}`,
        );
      const check = checkNarration(draft.script, brief, outline.outline);
      const saved = await saveScriptVersion(connection, parsed.id, {
        document: markForRevision(draft.script, check),
        parentVersion: parent as number | null,
        origin: 'generated',
        generationId,
        note: check.ok ? 'draft' : `draft: ${check.sectionsToRevise.length} section(s) to revise`,
      });
      return result({ ...saved, generationId, check }, 201);
    }),
  );
}

/**
 * Roadmap 116: GET returns `visual-intents.v1` for the latest version with its lint; POST
 * fills missing visual and animation intents (no model, no cost) and saves a new version.
 */
export async function readVisualIntentsRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const latest = await getScriptVersion(connection, parsed.id);
      if (!latest) return problem(409, 'no_script', 'The project has no script yet');
      return result({ scriptVersion: latest.version, ...visualIntentsReport(latest.document) });
    }),
  );
}

export async function applyVisualIntentsRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter((k) => !['parentVersion', 'overwrite'].includes(k));
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  const parent = json.parentVersion;
  if (!(Number.isInteger(parent) && (parent as number) > 0))
    return problem(400, 'invalid_input', 'parentVersion must be a version', 'parentVersion');
  if (json.overwrite !== undefined && typeof json.overwrite !== 'boolean')
    return problem(400, 'invalid_input', 'overwrite must be true or false', 'overwrite');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const latest = await getScriptVersion(connection, parsed.id);
      if (!latest) return problem(409, 'no_script', 'The project has no script yet');
      if (latest.version !== parent) throw new ScriptVersionConflict(latest.version);
      const brief = await snapshotBrief(connection, parsed.id, latest.snapshotVersion);
      if (!brief) throw new OutlineNoSnapshot();
      const outline = await getOutline(connection, parsed.id);
      const applied = applyVisualIntents(latest.document, brief, outline?.outline ?? null, {
        overwrite: json.overwrite === true,
      });
      const saved = await saveScriptVersion(connection, parsed.id, {
        document: applied.script,
        parentVersion: latest.version,
        origin: 'edited',
        note: `visual intents (116): ${applied.changedSegments.length} segment(s)`,
      });
      return result(
        {
          ...saved,
          changedSegments: applied.changedSegments,
          intents: visualIntentsReport(saved.version.document),
        },
        saved.created ? 201 : 200,
      );
    }),
  );
}

/**
 * Roadmap 117: run time of the latest script from words, voice pace and the film's pauses;
 * `wordsPerSecond` may be given for another voice (123). Thin material yields a warning and
 * only unused reviewed brief claims — never filler.
 */
export async function readScriptDurationRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const query = request.nextUrl.searchParams;
  const unknown = [...query.keys()].filter((k) => k !== 'wordsPerSecond');
  if (unknown.length) return problem(400, 'invalid_input', 'Unknown query parameter', unknown[0]);
  const raw = query.get('wordsPerSecond');
  if (
    query.getAll('wordsPerSecond').length > 1 ||
    (raw !== null && !/^[1-4](?:\.\d{1,2})?$/.test(raw))
  )
    return problem(
      400,
      'invalid_input',
      'wordsPerSecond must be between 1 and 4.99',
      'wordsPerSecond',
    );
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const latest = await getScriptVersion(connection, parsed.id);
      if (!latest) return problem(409, 'no_script', 'The project has no script yet');
      const brief = await snapshotBrief(connection, parsed.id, latest.snapshotVersion);
      return result({
        scriptVersion: latest.version,
        ...estimateScriptDuration(
          latest.document,
          brief,
          raw === null ? {} : { wordsPerSecond: Number(raw) },
        ),
      });
    }),
  );
}

/** Roadmap 118: the ScriptFactCheck report of the latest version with stored decisions. */
export async function factCheckFor(connection: Connection, projectId: string) {
  const latest = await getScriptVersion(connection, projectId);
  if (!latest) return null;
  const brief = await snapshotBrief(connection, projectId, latest.snapshotVersion);
  if (!brief) throw new OutlineNoSnapshot();
  const outline = await getOutline(connection, projectId);
  const reviews = await listFactReviews(connection, projectId);
  return {
    latest,
    report: factCheckScript(latest.document, brief, outline?.outline ?? null, reviews),
  };
}

export async function readFactCheckRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const checked = await factCheckFor(connection, parsed.id);
      if (!checked) return problem(409, 'no_script', 'The project has no script yet');
      return result({ scriptVersion: checked.latest.version, ...checked.report });
    }),
  );
}

export async function recordFactReviewRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['scriptVersion', 'findingId', 'decision', 'note'].includes(k),
  );
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  if (!(Number.isInteger(json.scriptVersion) && (json.scriptVersion as number) > 0))
    return problem(400, 'invalid_input', 'scriptVersion must be a version', 'scriptVersion');
  if (typeof json.findingId !== 'string' || !/^[0-9a-f]{16}$/.test(json.findingId))
    return problem(400, 'invalid_input', 'findingId is not valid', 'findingId');
  if (!factReviewDecisions.includes(json.decision as (typeof factReviewDecisions)[number]))
    return problem(400, 'invalid_input', 'Unknown decision', 'decision');
  if (json.note !== undefined && (typeof json.note !== 'string' || json.note.length > 1000))
    return problem(400, 'invalid_input', 'note must be text up to 1000 characters', 'note');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const checked = await factCheckFor(connection, parsed.id);
      if (!checked) return problem(409, 'no_script', 'The project has no script yet');
      if (checked.latest.version !== json.scriptVersion)
        throw new ScriptVersionConflict(checked.latest.version);
      const finding = checked.report.findings.find((f) => f.id === json.findingId);
      if (!finding) return problem(404, 'not_found', 'No such finding in the current report');
      await recordFactReview(connection, parsed.id, {
        scriptVersion: checked.latest.version,
        finding,
        decision: json.decision as (typeof factReviewDecisions)[number],
        ...(typeof json.note === 'string' ? { note: json.note } : {}),
      });
      const after = await factCheckFor(connection, parsed.id);
      return result({ scriptVersion: checked.latest.version, ...after!.report }, 201);
    }),
  );
}

const SECTION_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

function editOp(raw: unknown): ScriptEditOp | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'op must be an object';
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o);
  if (o.op === 'edit_segment') {
    if (keys.some((k) => !['op', 'segmentId', 'text'].includes(k))) return 'Unknown field in op';
    if (typeof o.segmentId !== 'string' || !SECTION_ID.test(o.segmentId))
      return 'segmentId is not valid';
    if (typeof o.text !== 'string' || !o.text.trim() || o.text.length > 600)
      return 'text must be 1–600 characters';
    return { op: 'edit_segment', segmentId: o.segmentId, text: o.text.trim() };
  }
  if (o.op === 'approve_section' || o.op === 'reopen_section') {
    if (keys.some((k) => !['op', 'sectionId'].includes(k))) return 'Unknown field in op';
    if (typeof o.sectionId !== 'string' || !SECTION_ID.test(o.sectionId))
      return 'sectionId is not valid';
    return { op: o.op, sectionId: o.sectionId };
  }
  return 'op must be edit_segment, approve_section or reopen_section';
}

/**
 * Roadmap 119: one editor operation on the latest version (wizard step 5). Only the named
 * section changes; the save guard (approvalViolations) protects every other approved section.
 * A section with open fact-check issues (118) cannot be approved.
 */
export async function editScriptRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter((k) => !['parentVersion', 'op'].includes(k));
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  if (!(Number.isInteger(json.parentVersion) && (json.parentVersion as number) > 0))
    return problem(400, 'invalid_input', 'parentVersion must be a version', 'parentVersion');
  const op = editOp(json.op);
  if (typeof op === 'string') return problem(400, 'invalid_input', op, 'op');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const latest = await getScriptVersion(connection, parsed.id);
      if (!latest) return problem(409, 'no_script', 'The project has no script yet');
      if (latest.version !== json.parentVersion) throw new ScriptVersionConflict(latest.version);
      if (op.op === 'approve_section') {
        const checked = await factCheckFor(connection, parsed.id);
        const open = checked?.report.findings.filter(
          (f) => f.open && f.severity === 'issue' && f.sectionId === op.sectionId,
        );
        if (open?.length)
          return problem(
            409,
            'open_issues',
            `Section ${op.sectionId} has ${open.length} open fact-check issue(s) (118)`,
            'sectionId',
          );
      }
      const next = applyScriptEdit(latest.document, op);
      const target = op.op === 'edit_segment' ? op.segmentId : op.sectionId;
      const saved = await saveScriptVersion(connection, parsed.id, {
        document: next,
        parentVersion: latest.version,
        origin: 'edited',
        note: `${op.op} ${target}`,
      });
      return result(saved, saved.created ? 201 : 200);
    }),
  );
}

/**
 * Roadmap 119: regenerates one section with the configured LLM from its outline chapter.
 * Every other section stays byte-identical; the new section always needs a fresh approval.
 */
export async function regenerateSectionRoute(
  request: NextRequest,
  params: Promise<{ id: string; sectionId: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['parentVersion', 'approvedMaxEur', 'mode'].includes(k),
  );
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  // "expand" (139, DEC-179) rewrites a too-short scene fuller from the same facts.
  if (json.mode !== undefined && json.mode !== 'regenerate' && json.mode !== 'expand')
    return problem(400, 'invalid_input', 'mode must be "regenerate" or "expand"', 'mode');
  const expand = json.mode === 'expand';
  if (!(Number.isInteger(json.parentVersion) && (json.parentVersion as number) > 0))
    return problem(400, 'invalid_input', 'parentVersion must be a version', 'parentVersion');
  const approved = json.approvedMaxEur;
  if (
    approved !== undefined &&
    !(typeof approved === 'number' && Number.isFinite(approved) && approved > 0 && approved <= 25)
  )
    return problem(400, 'invalid_input', 'approvedMaxEur must be 0–25', 'approvedMaxEur');
  const raw = await params;
  const sectionId = raw.sectionId;
  if (!SECTION_ID.test(sectionId))
    return problem(400, 'invalid_input', 'Invalid section identifier', 'sectionId');
  const parsed = await ids(Promise.resolve({ id: raw.id }));
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const latest = await getScriptVersion(connection, parsed.id);
      if (!latest) return problem(409, 'no_script', 'The project has no script yet');
      if (latest.version !== json.parentVersion) throw new ScriptVersionConflict(latest.version);
      const section = latest.document.sections.find((s) => s.id === sectionId);
      if (!section) return problem(404, 'not_found', 'No such section');
      if (section.status === 'approved')
        return problem(409, 'section_approved', 'Reopen the section before regenerating it');
      const outline = await getOutline(connection, parsed.id);
      const chapter = outline?.outline.chapters.find(
        (c) => 's-' + c.id.replace(/^ch-/, '') === sectionId,
      );
      if (!outline || !chapter)
        return problem(409, 'no_outline', 'The section has no chapter in the latest outline');
      const brief = await snapshotBrief(connection, parsed.id, latest.snapshotVersion);
      if (!brief) throw new OutlineNoSnapshot();
      const single = { ...outline.outline, chapters: [chapter] };
      const { id: generationId, record } = await runGeneration({
        adapter: llmAdapterFromEnv(process.env),
        prompt: expand ? expandPrompt : draftPrompt,
        input: expand
          ? expandPromptInput(outline.outline, chapter.id, latest.document, brief)
          : draftPromptInput(single, brief, outline.outline),
        store: llmGenerationStore(connection),
        purpose: expand ? 'script_expand' : 'script_section',
        projectId: parsed.id,
        monthlyCapEur: monthlyCapFromEnv(process.env),
        ...(typeof approved === 'number' ? { approvedMaxEur: approved } : {}),
      });
      const draft = scriptFromModel(record.output ?? '', single, brief);
      if (!draft.ok)
        return problem(
          422,
          'model_output_invalid',
          `The model answer is not a valid section (generation ${generationId}): ${draft.errors.slice(0, 3).join('; ')}`,
        );
      const next = applyScriptEdit(latest.document, {
        op: 'replace_section',
        sectionId,
        section: draft.script.sections[0]!,
      });
      const check = checkNarration(next, brief, outline.outline);
      const flagged = check.sectionsToRevise.includes(sectionId);
      const document = flagged
        ? applyScriptEdit(next, {
            op: 'replace_section',
            sectionId,
            section: { ...next.sections.find((s) => s.id === sectionId)!, status: 'needs_review' },
          })
        : next;
      const saved = await saveScriptVersion(connection, parsed.id, {
        document,
        parentVersion: latest.version,
        origin: 'regenerated',
        generationId,
        note:
          `${expand ? 'expand' : 'regenerate'} ${sectionId}` + (flagged ? ' (needs review)' : ''),
      });
      return result({ ...saved, generationId, check }, 201);
    }),
  );
}

/** Roadmap 120: why the latest version cannot be approved (scenes 119, fact check 118). */
export async function approvalBlockersFor(connection: Connection, projectId: string) {
  const checked = await factCheckFor(connection, projectId);
  if (!checked) return null;
  return scriptApprovalBlockers(checked.latest.document, checked.report.summary.openIssues);
}

export async function readScriptApprovalRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  if (request.nextUrl.searchParams.size)
    return problem(400, 'invalid_input', 'Query parameters are not allowed', 'query');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const state = await scriptApprovalState(connection, parsed.id);
      if (!state.latest) return problem(409, 'no_script', 'The project has no script yet');
      return result({ ...state, blockers: await approvalBlockersFor(connection, parsed.id) });
    }),
  );
}

/**
 * Roadmap 120: approve or revoke the editorial approval of the latest script version.
 * Approval needs every scene approved and no open fact-check issue; it holds only for this
 * exact version and content hash.
 */
export async function recordScriptApprovalRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter((k) => !['scriptVersion', 'decision', 'note'].includes(k));
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  if (!(Number.isInteger(json.scriptVersion) && (json.scriptVersion as number) > 0))
    return problem(400, 'invalid_input', 'scriptVersion must be a version', 'scriptVersion');
  if (json.decision !== 'approved' && json.decision !== 'revoked')
    return problem(400, 'invalid_input', 'decision must be approved or revoked', 'decision');
  if (json.note !== undefined && (typeof json.note !== 'string' || json.note.length > 1000))
    return problem(400, 'invalid_input', 'note must be text up to 1000 characters', 'note');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const blockers = await approvalBlockersFor(connection, parsed.id);
      if (!blockers) return problem(409, 'no_script', 'The project has no script yet');
      const state = await recordScriptApproval(connection, parsed.id, {
        scriptVersion: json.scriptVersion as number,
        decision: json.decision as 'approved' | 'revoked',
        blockers,
        ...(typeof json.note === 'string' ? { note: json.note } : {}),
      });
      return result({ ...state, blockers: await approvalBlockersFor(connection, parsed.id) }, 201);
    }),
  );
}

/**
 * Roadmap 120: voice (M10), media and render work registers the script fingerprint it was
 * made from; only an approved version can be the basis.
 */
export async function recordScriptDependencyRoute(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = body.json as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['kind', 'refId', 'scriptVersion', 'sectionIds'].includes(k),
  );
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  if (!scriptDependencyKinds.includes(json.kind as (typeof scriptDependencyKinds)[number]))
    return problem(400, 'invalid_input', 'kind must be voice, media or render', 'kind');
  if (typeof json.refId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(json.refId))
    return problem(400, 'invalid_input', 'refId is not valid', 'refId');
  if (!(Number.isInteger(json.scriptVersion) && (json.scriptVersion as number) > 0))
    return problem(400, 'invalid_input', 'scriptVersion must be a version', 'scriptVersion');
  if (
    json.sectionIds !== undefined &&
    !(
      Array.isArray(json.sectionIds) &&
      json.sectionIds.length <= 20 &&
      json.sectionIds.every((x) => typeof x === 'string' && SECTION_ID.test(x))
    )
  )
    return problem(400, 'invalid_input', 'sectionIds must be section ids', 'sectionIds');
  const parsed = await ids(params);
  if (!parsed) return problem(400, 'invalid_input', 'Invalid project identifier', 'id');
  return databaseAction((connection) =>
    guarded(async () => {
      const state = await recordScriptDependency(connection, parsed.id, {
        kind: json.kind as (typeof scriptDependencyKinds)[number],
        refId: json.refId as string,
        scriptVersion: json.scriptVersion as number,
        ...(Array.isArray(json.sectionIds) ? { sectionIds: json.sectionIds as string[] } : {}),
      });
      return result(state, 201);
    }),
  );
}

export function rejectScriptApprovalMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectScriptEditMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}

export function rejectFactCheckMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}

export function rejectFactReviewMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}

export function rejectScriptDurationMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}

export function rejectVisualIntentsMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectScriptGenerateMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}

export function rejectScriptMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD, POST');
}

export function rejectScriptVersionMethod(request: NextRequest) {
  return methodDenied(request, 'GET, HEAD');
}
