import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uiState, uiStateActions, uiStateKindForStatus, uiStateKinds } from '../dist/ui-states.js';

test('every state is actionable: title, body and at least one known next action', () => {
  for (const kind of uiStateKinds) {
    const s = uiState(kind);
    assert.ok(s.title.length > 5 && s.body.length > 10, kind);
    assert.ok(s.actions.length >= 1, kind + ' needs a next action');
    for (const a of s.actions) assert.ok(uiStateActions.includes(a), kind + ':' + a);
  }
});

test('the roadmap 072 situations are all covered', () => {
  for (const kind of [
    'provider_unavailable',
    'no_results',
    'missing_media',
    'invalid_source',
    'render_failed',
    'session_expired',
  ])
    assert.ok(uiStateKinds.includes(kind), kind);
});

test('errors interrupt (alert), empty states inform (notice); failures reassure about data', () => {
  assert.equal(uiState('no_results').tone, 'notice');
  assert.equal(uiState('empty').tone, 'notice');
  assert.equal(uiState('render_failed').tone, 'alert');
  for (const kind of ['session_expired', 'service_unavailable', 'edit_conflict', 'render_failed'])
    assert.ok(uiState(kind).safety, kind);
  assert.equal(uiState('empty', { title: 'No projects yet' }).title, 'No projects yet');
});

test('HTTP status maps to the matching state', () => {
  assert.equal(uiStateKindForStatus(401), 'session_expired');
  assert.equal(uiStateKindForStatus(404), 'not_found');
  assert.equal(uiStateKindForStatus(409), 'edit_conflict');
  assert.equal(uiStateKindForStatus(400), 'invalid_input');
  assert.equal(uiStateKindForStatus(502), 'provider_unavailable');
  assert.equal(uiStateKindForStatus(503), 'service_unavailable');
  assert.equal(uiStateKindForStatus(500), 'service_unavailable');
});
