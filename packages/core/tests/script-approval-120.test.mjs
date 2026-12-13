// Roadmap 120: script approval bound to a version; downstream work becomes "recheck".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateScriptDocument } from '../dist/script-model.js';
import { applyScriptEdit } from '../dist/script-editor.js';
import { currentScriptApproval, dependencyState, scriptApprovalBlockers, scriptFingerprint } from '../dist/script-approval.js';

const keys = ['hook', 'context', 'event', 'science', 'consequences', 'conclusion'];
const doc = validateScriptDocument({
  schema: 'script.v1', projectId: '00000000-0000-4000-8000-000000000120', title: 'T', language: 'en',
  basedOn: { snapshotVersion: 1, snapshotHash: 'a'.repeat(64) }, templateVersion: 't',
  sections: keys.map((key, i) => ({ id: 's-' + (i + 1), key, title: key, status: 'approved', segments: [{ id: `g-${i + 1}-1`, text: `Sentence number ${i + 1}.`, expectedDurationSeconds: 1, visualIntent: { kind: 'map', subject: 'Track' } }] })),
}).document;
const dep = (kind, sectionIds = []) => ({ kind, refId: kind + '-1', scriptVersion: 3, sectionIds, fingerprint: scriptFingerprint(doc) });

test('120: approval needs approved scenes and no open issues', () => {
  assert.deepEqual(scriptApprovalBlockers(doc, 0), []);
  const reopened = applyScriptEdit(doc, { op: 'reopen_section', sectionId: 's-2' });
  assert.match(scriptApprovalBlockers(reopened, 2).join(' | '), /1 scene\(s\) not approved yet: context \| 2 open fact-check/);
});

test('120: the approval holds only for its exact version and hash', () => {
  const rec = { scriptVersion: 3, contentHash: 'h3', decision: 'approved', note: '', approver: 'admin', createdAt: '2026-12-13T10:00:00Z' };
  assert.equal(currentScriptApproval({ version: 3, contentHash: 'h3' }, [rec]).approved, true);
  const later = currentScriptApproval({ version: 4, contentHash: 'h4' }, [rec]);
  assert.equal(later.approved, false);
  assert.equal(later.staleSince, 3);
  const revoked = { ...rec, decision: 'revoked', createdAt: '2026-12-13T11:00:00Z' };
  assert.equal(currentScriptApproval({ version: 3, contentHash: 'h3' }, [rec, revoked]).approved, false);
});

test('120 acceptance: old voice audio is never treated as approved for new text', () => {
  assert.equal(dependencyState(dep('voice', ['s-2']), doc, true).status, 'current');
  const changed = applyScriptEdit(doc, { op: 'edit_segment', segmentId: 'g-2-1', text: 'A different sentence.' });
  const voice = dependencyState(dep('voice', ['s-2']), changed, true);
  assert.equal(voice.status, 'recheck');
  assert.match(voice.reasons.join(), /s-2: the narration text changed/);
  // Even after the new text is approved again, the old audio stays "recheck".
  const reapproved = applyScriptEdit(changed, { op: 'approve_section', sectionId: 's-2' });
  assert.equal(dependencyState(dep('voice', ['s-2']), reapproved, true).status, 'recheck');
  // Voice of an untouched scene stays current; the render of the whole film does not.
  assert.equal(dependencyState(dep('voice', ['s-5']), reapproved, true).status, 'current');
  assert.equal(dependencyState(dep('render'), reapproved, true).status, 'recheck');
  // Text-only change keeps media current; a direction change flags it.
  assert.equal(dependencyState(dep('media', ['s-2']), reapproved, true).status, 'current');
  // Without a current approval everything waits.
  assert.match(dependencyState(dep('voice', ['s-5']), doc, false).reasons.join(), /not approved/);
});
