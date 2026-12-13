import {
  editSegmentText,
  ScriptEditError,
  validateScriptDocument,
  type ScriptDocumentV1,
  type ScriptSectionV1,
} from './script-model.js';
import { canonicalJson } from './topic-snapshot.js';

/**
 * Roadmap 119: edit operations of the Script Studio (wizard step 5). Every operation touches
 * exactly one section; `approvalViolations` is the guard that every saved version must pass,
 * so an edit, a regeneration or a stale editor can never silently change or drop another
 * approved section.
 */
export const SCRIPT_EDITOR_VERSION = 'script-editor-119-v1';

export type ScriptEditOp =
  | { op: 'edit_segment'; segmentId: string; text: string }
  | { op: 'approve_section'; sectionId: string }
  | { op: 'reopen_section'; sectionId: string }
  | { op: 'replace_section'; sectionId: string; section: ScriptSectionV1 };

// Canonical: a version read back from jsonb has its keys in another order.
const content = (s: ScriptSectionV1) =>
  canonicalJson([s.key, s.title, s.thesis ?? null, s.segments]);

function withSection(
  doc: ScriptDocumentV1,
  sectionId: string,
  change: (s: ScriptSectionV1) => ScriptSectionV1,
): ScriptDocumentV1 {
  if (!doc.sections.some((s) => s.id === sectionId))
    throw new ScriptEditError('segment_not_found', `No section ${sectionId}.`);
  const result = validateScriptDocument({
    ...doc,
    sections: doc.sections.map((s) => (s.id === sectionId ? change(s) : s)),
  });
  if (!result.ok) throw new ScriptEditError('invalid', result.errors.join('; '));
  return result.document;
}

/** Applies one operation to a copy of the document; all other sections stay identical. */
export function applyScriptEdit(doc: ScriptDocumentV1, edit: ScriptEditOp): ScriptDocumentV1 {
  switch (edit.op) {
    case 'edit_segment':
      return editSegmentText(doc, edit.segmentId, edit.text);
    case 'approve_section':
      return withSection(doc, edit.sectionId, (s) => ({ ...s, status: 'approved' }));
    case 'reopen_section':
      return withSection(doc, edit.sectionId, (s) => ({
        ...s,
        status: s.status === 'approved' ? 'needs_review' : s.status,
      }));
    case 'replace_section':
      // A regenerated section keeps its place and id and always needs a fresh approval.
      return withSection(doc, edit.sectionId, (s) => ({
        ...edit.section,
        id: s.id,
        key: s.key,
        status: edit.section.status === 'needs_review' ? 'needs_review' : 'draft',
      }));
  }
}

/**
 * Compares a new version with its parent. An approved section may only stay approved with
 * unchanged content; changing or removing it requires reopening it first. A section can only
 * become approved without a content change in the same step.
 */
export function approvalViolations(
  parent: ScriptDocumentV1 | null,
  next: ScriptDocumentV1,
): string[] {
  const before = new Map((parent?.sections ?? []).map((s) => [s.id, s]));
  const after = new Map(next.sections.map((s) => [s.id, s]));
  const out: string[] = [];
  for (const [id, old] of before) {
    if (old.status !== 'approved') continue;
    const now = after.get(id);
    if (!now) out.push(`${id}: approved section was removed; reopen it first`);
    else if (now.status === 'approved' && content(now) !== content(old))
      out.push(`${id}: approved section was changed without reopening`);
  }
  for (const [id, now] of after) {
    if (now.status !== 'approved') continue;
    const old = before.get(id);
    if (!old) out.push(`${id}: a new section cannot be approved in the same step`);
    else if (old.status !== 'approved' && content(now) !== content(old))
      out.push(`${id}: a section cannot be changed and approved in the same step`);
  }
  return out;
}

/** Ids of approved sections; used by the UI and the check to prove nothing else moved. */
export const approvedSections = (doc: ScriptDocumentV1) =>
  doc.sections.filter((s) => s.status === 'approved').map((s) => s.id);
