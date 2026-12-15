// Roadmap 132: register differences between the frozen and the live source register.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerChanges, sortRegister } from '../dist/source-register.js';

const s = (id, revision, name = 'S' + id) => ({ sourceId: id, revision, name, kind: 'rss', baseUrl: 'https://x.example/' + id });

test('equal registers have no changes and sort stably', () => {
  assert.deepEqual(registerChanges([s('b', 1), s('a', 2)], [s('a', 2), s('b', 1)]), []);
  assert.deepEqual(sortRegister([s('b', 1), s('a', 2)]).map((x) => x.sourceId), ['a', 'b']);
  assert.deepEqual(Object.keys(sortRegister([{ ...s('a', 1), extra: true }])[0]), ['sourceId', 'revision', 'name', 'kind', 'baseUrl']);
});

test('added, removed and changed sources are named with their revisions', () => {
  const changes = registerChanges([s('a', 1), s('b', 3)], [s('a', 2, 'A renamed'), s('c', 1)]);
  assert.deepEqual(changes, [
    { kind: 'changed', sourceId: 'a', name: 'A renamed', fromRevision: 1, toRevision: 2 },
    { kind: 'added', sourceId: 'c', name: 'Sc', fromRevision: null, toRevision: 1 },
    { kind: 'removed', sourceId: 'b', name: 'Sb', fromRevision: 3, toRevision: null },
  ]);
});
