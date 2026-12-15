// Roadmap 134: media workflow orchestration. Data is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dependentsOf,
  MEDIA_JOBS,
  MEDIA_STAGE_INPUTS,
  mediaWorkflow,
  workflowIsAcyclic,
} from '../dist/media-workflow.js';

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const base = (over = {}) => ({
  locked: false,
  snapshot: { topicKey: 'c-k', version: 1 },
  initialSearch: null,
  approvedMedia: 0,
  mediaFingerprint: 'm0',
  script: { latestVersion: null, approved: null },
  sceneSearch: null,
  selection: null,
  attempts: {},
  ...over,
});
const states = (r) => Object.fromEntries(r.stages.map((s) => [s.stage, s.state]));

test('134: the graph is forward-only and media never feed the script', () => {
  assert.equal(workflowIsAcyclic(), true);
  assert.deepEqual(MEDIA_STAGE_INPUTS.script, ['snapshot']);
  for (const m of ['initial_search', 'initial_pick', 'scene_search', 'preselection'])
    assert.equal(dependentsOf(m).includes('script'), false, m);
  assert.deepEqual(dependentsOf('snapshot'), [
    'initial_search',
    'initial_pick',
    'script',
    'scene_search',
    'preselection',
  ]);
  assert.deepEqual(dependentsOf('script'), ['scene_search', 'preselection']);
  assert.deepEqual(dependentsOf('initial_pick'), ['preselection']);
  assert.deepEqual([...MEDIA_JOBS], ['initial_search', 'scene_search', 'preselection']);
});

test('134: order — first search after the topic, script by hand, then scene search and preselection', () => {
  const none = mediaWorkflow(base({ snapshot: null }));
  assert.deepEqual(none.jobs, []);
  assert.equal(states(none).initial_search, 'waiting');

  let r = mediaWorkflow(base());
  assert.deepEqual(r.jobs, ['initial_search']);
  assert.equal(states(r).script, 'manual');
  assert.equal(states(r).scene_search, 'waiting');

  r = mediaWorkflow(base({ initialSearch: { topicKey: 'c-k', snapshotVersion: 1, version: 1 } }));
  assert.deepEqual(r.jobs, []);
  assert.equal(states(r).initial_pick, 'manual');

  const approved = base({
    initialSearch: { topicKey: 'c-k', snapshotVersion: 1, version: 1 },
    approvedMedia: 2,
    mediaFingerprint: 'm2',
    script: { latestVersion: 3, approved: { version: 3, hash: H1 } },
  });
  r = mediaWorkflow(approved);
  assert.deepEqual(r.jobs, ['scene_search']);
  assert.equal(states(r).preselection, 'waiting');
  r = mediaWorkflow({ ...approved, sceneSearch: { scriptVersion: 3, scriptHash: H1, version: 1 } });
  assert.deepEqual(r.jobs, ['preselection']);
  const finished = {
    ...approved,
    sceneSearch: { scriptVersion: 3, scriptHash: H1, version: 1 },
    selection: { scriptVersion: 3, scriptHash: H1, version: 1 },
    attempts: { preselection: [`3:${H1}:m2`] },
  };
  r = mediaWorkflow(finished);
  assert.deepEqual(r.jobs, []);
  assert.ok(
    r.stages.every((s) => s.state === 'done'),
    JSON.stringify(states(r)),
  );
});

test('134: changes trigger only the affected jobs', () => {
  const finished = base({
    initialSearch: { topicKey: 'c-k', snapshotVersion: 1, version: 1 },
    approvedMedia: 2,
    mediaFingerprint: 'm2',
    script: { latestVersion: 3, approved: { version: 3, hash: H1 } },
    sceneSearch: { scriptVersion: 3, scriptHash: H1, version: 1 },
    selection: { scriptVersion: 3, scriptHash: H1, version: 1 },
    attempts: { preselection: [`3:${H1}:m2`] },
  });
  // New snapshot: only the first search; the approved script and its media stay.
  assert.deepEqual(mediaWorkflow({ ...finished, snapshot: { topicKey: 'c-k', version: 2 } }).jobs, [
    'initial_search',
  ]);
  // New media approved: only the preselection.
  assert.deepEqual(mediaWorkflow({ ...finished, approvedMedia: 3, mediaFingerprint: 'm3' }).jobs, [
    'preselection',
  ]);
  // Changed approved script: scene search, then preselection (after the search).
  const changed = { ...finished, script: { latestVersion: 4, approved: { version: 4, hash: H2 } } };
  assert.deepEqual(mediaWorkflow(changed).jobs, ['scene_search']);
  assert.deepEqual(
    mediaWorkflow({ ...changed, sceneSearch: { scriptVersion: 4, scriptHash: H2, version: 2 } })
      .jobs,
    ['preselection'],
  );
  // Script edited but not approved again: media wait for the new approval.
  const unapproved = { ...finished, script: { latestVersion: 4, approved: null } };
  const u = mediaWorkflow(unapproved);
  assert.deepEqual(u.jobs, []);
  assert.equal(states(u).script, 'manual');
  // Locked projects run nothing.
  assert.deepEqual(
    mediaWorkflow({ ...finished, locked: true, snapshot: { topicKey: 'c-k', version: 2 } }).jobs,
    [],
  );
});

test('134: no endless loop — a job is never due twice for the same input', () => {
  let facts = base();
  const ran = [];
  // Simulate an orchestrator whose searches always fail: each job is tried once, then stops.
  for (let i = 0; i < 10; i++) {
    const r = mediaWorkflow(facts);
    if (!r.jobs.length) break;
    const job = r.jobs[0];
    ran.push(job);
    const fp = r.stages.find((s) => s.stage === job).fingerprint;
    facts = {
      ...facts,
      attempts: { ...facts.attempts, [job]: [...(facts.attempts[job] ?? []), fp] },
    };
  }
  assert.deepEqual(ran, ['initial_search']);
  assert.equal(states(mediaWorkflow(facts)).initial_search, 'attempted');
  // A new snapshot is a new input: the search is due again, once.
  assert.deepEqual(mediaWorkflow({ ...facts, snapshot: { topicKey: 'c-k', version: 2 } }).jobs, [
    'initial_search',
  ]);
  // Preselection that changes nothing (same media) is not repeated.
  const pre = base({
    initialSearch: { topicKey: 'c-k', snapshotVersion: 1, version: 1 },
    approvedMedia: 1,
    mediaFingerprint: 'm1',
    script: { latestVersion: 1, approved: { version: 1, hash: H1 } },
    sceneSearch: { scriptVersion: 1, scriptHash: H1, version: 1 },
    selection: { scriptVersion: 1, scriptHash: H1, version: 1 },
    attempts: { preselection: [`1:${H1}:m0`] },
  });
  assert.deepEqual(mediaWorkflow(pre).jobs, ['preselection']);
  assert.deepEqual(
    mediaWorkflow({ ...pre, attempts: { preselection: [`1:${H1}:m0`, `1:${H1}:m1`] } }).jobs,
    [],
  );
});
