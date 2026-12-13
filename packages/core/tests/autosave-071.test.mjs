import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appendStepVersion,
  canLeaveWithoutLoss,
  parseStepVersions,
  saveState,
  saveStateLabels,
  STEP_VERSION_LIMIT,
} from '../dist/autosave.js';
import { parseApiWizardChange } from '../dist/api-v1.js';

const v = (revision, notes, reason = 'checkpoint') => ({
  revision,
  notes,
  reason,
  savedAt: '2026-12-13T10:00:00.000Z',
});

test('stored versions are parsed defensively and capped', () => {
  assert.deepEqual(parseStepVersions(undefined), []);
  assert.deepEqual(parseStepVersions({}), []);
  const parsed = parseStepVersions([
    v(1, 'a'),
    { ...v(2, 'b'), reason: 'approved' },
    { ...v(3, 'c'), savedAt: 'never' },
    { ...v(4, 'd'), extra: 'dropped' },
    'junk',
  ]);
  assert.deepEqual(parsed, [v(1, 'a'), v(4, 'd')]);
  const many = Array.from({ length: 30 }, (_, i) => v(i + 1, 'n' + i));
  assert.equal(parseStepVersions(many).length, STEP_VERSION_LIMIT);
  assert.equal(parseStepVersions(many)[0].revision, 11, 'oldest drop out');
});

test('appending is idempotent for the same notes and reason', () => {
  assert.equal(appendStepVersion([v(1, 'a')], v(2, 'a')), null);
  assert.equal(appendStepVersion([v(1, 'a', 'submitted')], v(2, 'a')).length, 2);
  const full = Array.from({ length: STEP_VERSION_LIMIT }, (_, i) => v(i + 1, 'n' + i));
  const next = appendStepVersion(full, v(99, 'new'));
  assert.equal(next.length, STEP_VERSION_LIMIT);
  assert.equal(next.at(-1).revision, 99);
});

test('save state priority and labels; leaving is safe only when saved', () => {
  const base = { readonly: false, conflict: false, failed: false, saving: false, dirty: false };
  assert.equal(saveState(base), 'saved');
  assert.equal(saveState({ ...base, dirty: true }), 'unsaved');
  assert.equal(saveState({ ...base, dirty: true, saving: true }), 'saving');
  assert.equal(saveState({ ...base, saving: true, failed: true }), 'error');
  assert.equal(saveState({ ...base, failed: true, conflict: true }), 'conflict');
  assert.equal(saveState({ ...base, conflict: true, readonly: true }), 'readonly');
  assert.equal(saveStateLabels.saved, 'All changes saved');
  assert.equal(canLeaveWithoutLoss('saved'), true);
  for (const s of ['saving', 'unsaved', 'error', 'conflict'])
    assert.equal(canLeaveWithoutLoss(s), false);
});

test('wizard change accepts the checkpoint action and nothing else new', () => {
  assert.deepEqual(parseApiWizardChange({ expectedRevision: 2, action: 'checkpoint' }), {
    expectedRevision: 2,
    action: 'checkpoint',
  });
  assert.throws(() => parseApiWizardChange({ expectedRevision: 2, action: 'approve' }));
  assert.throws(() => parseApiWizardChange({ expectedRevision: 2, action: 'regenerated' }));
});
