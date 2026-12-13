// Roadmap 119: editor operations touch one section; approved sections are protected.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateScriptDocument } from '../dist/script-model.js';
import { applyScriptEdit, approvalViolations, approvedSections } from '../dist/script-editor.js';

const keys = ['hook', 'context', 'event', 'science', 'consequences', 'conclusion'];
const base = validateScriptDocument({
  schema: 'script.v1', projectId: '00000000-0000-4000-8000-000000000119', title: 'T', language: 'en',
  basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) }, templateVersion: 't',
  sections: keys.map((key, i) => ({ id: 's-' + (i + 1), key, title: key, segments: [{ id: `g-${i + 1}-1`, text: `Sentence number ${i + 1}.`, expectedDurationSeconds: 1 }] })),
}).document;
const approveAll = (doc) => doc.sections.reduce((d, s) => applyScriptEdit(d, { op: 'approve_section', sectionId: s.id }), doc);

test('119 acceptance: a change to scene 4 leaves every other approved scene untouched', () => {
  const approved = approveAll(base);
  assert.equal(approvalViolations(base, approved).length, 0, 'approving without change is fine');
  const edited = applyScriptEdit(approved, { op: 'edit_segment', segmentId: 'g-4-1', text: 'A new sentence for scene four.' });
  assert.deepEqual(approvedSections(edited), ['s-1', 's-2', 's-3', 's-5', 's-6']);
  assert.equal(edited.sections[3].status, 'needs_review');
  for (const i of [0, 1, 2, 4, 5]) assert.deepEqual(edited.sections[i], approved.sections[i]);
  assert.deepEqual(approvalViolations(approved, edited), []);
});

test('119: the save guard refuses silent changes and removals of approved sections', () => {
  const approved = approveAll(base);
  // A stale editor sends an old text for scene 2 while it is still approved.
  const stale = structuredClone(approved);
  stale.sections[1].segments[0].text = 'Overwritten by a stale tab.';
  assert.match(approvalViolations(approved, stale).join(), /s-2: approved section was changed/);
  // Dropping an approved section.
  const dropped = { ...approved, sections: approved.sections.filter((s) => s.id !== 's-5') };
  assert.match(approvalViolations(approved, dropped).join(), /s-5: approved section was removed/);
  // Changing and approving in one step.
  const sneaky = structuredClone(base);
  sneaky.sections[0].status = 'approved';
  sneaky.sections[0].segments[0].text = 'Changed and approved.';
  assert.match(approvalViolations(base, sneaky).join(), /s-1: a section cannot be changed and approved/);
  // Reopening first is the legal way.
  const reopened = applyScriptEdit(approved, { op: 'reopen_section', sectionId: 's-5' });
  assert.equal(reopened.sections[4].status, 'needs_review');
  assert.deepEqual(approvalViolations(approved, reopened), []);
});

test('119: a regenerated section keeps id and place and needs a fresh approval', () => {
  const approved = approveAll(base);
  const reopened = applyScriptEdit(approved, { op: 'reopen_section', sectionId: 's-3' });
  const replaced = applyScriptEdit(reopened, {
    op: 'replace_section',
    sectionId: 's-3',
    section: { id: 'x', key: 'hook', title: 'New', thesis: '', status: 'approved', segments: [{ id: 'g-3-1', text: 'Regenerated text.', sourceRefs: [], expectedDurationSeconds: 1, visualIntent: null, animationIntent: null }] },
  });
  assert.equal(replaced.sections[2].id, 's-3');
  assert.equal(replaced.sections[2].key, 'event');
  assert.equal(replaced.sections[2].status, 'draft');
  assert.deepEqual(approvalViolations(reopened, replaced), []);
  assert.throws(() => applyScriptEdit(base, { op: 'approve_section', sectionId: 's-9' }), /No section/);
});

test('119: key order (as read back from jsonb) is not a change', () => {
  const approved = approveAll(base);
  const reordered = JSON.parse(JSON.stringify(approved, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
  assert.deepEqual(approvalViolations(reordered, approveAll(reordered)), []);
  assert.deepEqual(approvalViolations(approved, reordered), []);
});
