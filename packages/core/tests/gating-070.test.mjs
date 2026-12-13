import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBlockers, stepGateSummary, stepMissing, submitBlockers } from '../dist/gating.js';

const steps = (notes, reviewState = 'draft') =>
  notes.map((n, i) => ({ number: i + 1, notes: n, reviewState }));
const complete = [
  'Hurricanes in a warming ocean\nWhy the season was unusual',
  'NOAA outlook https://www.noaa.gov/news',
  'Rapid intensification',
  'NASA SVS clips 5683, 5681',
  'Script V1 draft',
  'Calm, clear, documentary',
  'Render at 1080p30',
];
const ok = (scope) => ({ scope, status: 'approved' });

test('each step names its missing input; drafts with content pass', () => {
  assert.equal(stepMissing(1, '')[0]?.message, 'Add the topic in the first line of the brief');
  assert.equal(stepMissing(1, '\n  \nAb').length, 1, 'topic line needs 3 characters');
  assert.deepEqual(stepMissing(1, '\nOcean heat'), []);
  assert.equal(stepMissing(2, 'see noaa.gov').length, 1, 'bare domain is not a source link');
  assert.deepEqual(stepMissing(2, 'Source: https://www.nesdis.noaa.gov/x'), []);
  for (const n of [3, 4, 5, 6, 7]) {
    assert.equal(stepMissing(n, '   ')[0]?.step, n);
    assert.deepEqual(stepMissing(n, 'x'), []);
  }
});

test('submit button reasons are explicit and empty only when submission is possible', () => {
  const base = {
    readonly: false,
    dirty: false,
    saving: false,
    failed: false,
    notes: 'x',
    reviewState: 'draft',
  };
  assert.deepEqual(submitBlockers(base), []);
  assert.deepEqual(submitBlockers({ ...base, notes: ' ' }), ['Write notes for this step first.']);
  assert.deepEqual(submitBlockers({ ...base, dirty: true }), [
    'Wait until your changes are saved.',
  ]);
  assert.deepEqual(submitBlockers({ ...base, failed: true, dirty: true }), [
    'Resolve the save error first.',
  ]);
  assert.match(submitBlockers({ ...base, reviewState: 'submitted' })[0], /Already submitted/);
  assert.match(submitBlockers({ ...base, readonly: true })[0], /read-only/);
});

test('new project lists every missing prerequisite before render, in studio order', () => {
  const reasons = renderBlockers({
    projectStatus: 'draft',
    steps: steps(['', '', '', '', '', '', '']),
    approvals: [],
    artifacts: { unreviewed: 0, blocked: 0 },
  });
  const codes = reasons.map((r) => r.code);
  assert.equal(codes.filter((c) => c === 'input_missing').length, 7);
  assert.equal(codes.filter((c) => c === 'review_missing').length, 7);
  assert.deepEqual(codes.slice(-3), [
    'script_approval_missing',
    'rights_approval_missing',
    'render_approval_missing',
  ]);
  assert.equal(reasons[0]?.message, 'New Video: Add the topic in the first line of the brief');
  assert.ok(reasons.every((r) => r.step >= 1 && r.step <= 7));
});

test('only the real gaps remain; a fully prepared version has no blockers', () => {
  const almost = renderBlockers({
    projectStatus: 'in_review',
    steps: steps(complete, 'submitted'),
    approvals: [ok('script'), { scope: 'rights', status: 'pending' }, ok('render')],
    artifacts: { unreviewed: 2, blocked: 1 },
  });
  assert.deepEqual(
    almost.map((r) => r.message),
    [
      '1 media item is blocked or rejected for rights reasons',
      '2 media items have no rights review yet',
      'Rights clearance is missing',
    ],
  );
  assert.deepEqual(
    renderBlockers({
      projectStatus: 'approved',
      steps: steps(complete, 'submitted'),
      approvals: [ok('script'), ok('rights'), ok('render')],
      artifacts: { unreviewed: 0, blocked: 0 },
    }),
    [],
  );
  assert.equal(
    renderBlockers({
      projectStatus: 'archived',
      steps: steps(complete, 'submitted'),
      approvals: [ok('script'), ok('rights'), ok('render')],
      artifacts: { unreviewed: 0, blocked: 0 },
    })[0]?.code,
    'project_archived',
  );
});

test('sidebar summary: missing, ready or submitted per step', () => {
  const summary = stepGateSummary([
    { number: 1, notes: '', reviewState: 'draft' },
    { number: 2, notes: 'https://www.noaa.gov/a', reviewState: 'draft' },
    { number: 3, notes: 'Angle', reviewState: 'submitted' },
  ]);
  assert.deepEqual(
    summary.map((s) => s.state),
    ['missing', 'ready', 'submitted'],
  );
});
