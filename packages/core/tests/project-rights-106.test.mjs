import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  effectiveProjectRights,
  mediaRightsSummary,
  parseProjectRightsInput,
} from '../dist/project-rights.js';

const gate = (usable, status = usable ? 'cleared' : 'unreviewed') => ({
  version: 'x',
  context: 'film',
  usable,
  status,
  reasons: usable ? [] : [status],
  credit: null,
});
const license = { id: 'L1', attributionRequired: true, attribution: 'Credit A' };
const snap = (status, over = {}) => ({
  status,
  licenseId: 'L1',
  fileSha256: 'a'.repeat(64),
  credit: 'Credit A',
  creditRequired: true,
  ...over,
});
const sha = 'a'.repeat(64);

test('106: effective project rights are fail-closed', () => {
  let r = effectiveProjectRights({ filmGate: gate(false), license: null, fileSha256: null, snapshot: null });
  assert.deepEqual([r.status, r.reasons, r.approvable], ['pending', ['rights_unreviewed', 'confirmation_missing'], false]);
  r = effectiveProjectRights({ filmGate: gate(false, 'blocked'), license, fileSha256: sha, snapshot: snap('approved') });
  assert.equal(r.status, 'blocked');
  r = effectiveProjectRights({ filmGate: gate(true), license, fileSha256: sha, snapshot: snap('approved') });
  assert.deepEqual([r.status, r.reasons, r.credit], ['approved', [], 'Credit A']);
  r = effectiveProjectRights({ filmGate: gate(true), license: { ...license, id: 'L2' }, fileSha256: sha, snapshot: snap('approved') });
  assert.deepEqual([r.status, r.reasons, r.credit], ['pending', ['license_changed'], null]);
  r = effectiveProjectRights({ filmGate: gate(true), license, fileSha256: 'b'.repeat(64), snapshot: snap('approved') });
  assert.deepEqual(r.reasons, ['file_changed']);
  r = effectiveProjectRights({ filmGate: gate(true), license, fileSha256: sha, snapshot: snap('approved', { credit: null }) });
  assert.deepEqual([r.status, r.reasons], ['blocked', ['credit_missing']]);
  r = effectiveProjectRights({ filmGate: gate(true), license, fileSha256: sha, snapshot: snap('blocked') });
  assert.deepEqual([r.status, r.reasons, r.approvable], ['blocked', ['confirmed_blocked'], true]);
  r = effectiveProjectRights({ filmGate: gate(true), license, fileSha256: sha, snapshot: snap('pending') });
  assert.deepEqual([r.status, r.reasons], ['pending', ['confirmed_pending']]);
});

test('106: input parsing and summary', () => {
  assert.equal(parseProjectRightsInput({ status: 'approved', reason: '  ok  fine ' }).ok, true);
  assert.equal(parseProjectRightsInput({ status: 'approved', reason: '  ok  fine ' }).value.reason, 'ok fine');
  assert.equal(parseProjectRightsInput({ status: 'cleared', reason: 'abc' }).ok, false);
  assert.equal(parseProjectRightsInput({ status: 'approved', reason: 'ab' }).ok, false);
  assert.equal(parseProjectRightsInput({ status: 'approved', reason: 'abc', x: 1 }).ok, false);
  assert.equal(parseProjectRightsInput([]).ok, false);
  assert.deepEqual(mediaRightsSummary([{ status: 'approved' }, { status: 'pending' }, { status: 'blocked' }, { status: 'pending' }]), {
    approved: 1,
    pending: 2,
    blocked: 1,
  });
});
