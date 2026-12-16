// Roadmap 138: dependency graph, invalidation and paid-regeneration warnings. Synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ARTIFACT_ORDER,
  ARTIFACTS,
  artifactKeys,
  changeImpact,
  dependentsOf,
  evaluateDependencies,
} from '../dist/dependency-graph.js';

const all = (over = {}) =>
  Object.fromEntries(
    artifactKeys.map((k) => [k, { exists: true, matchesInputs: true, ...(over[k] ?? {}) }]),
  );

test('138 graph: acyclic, every input before its dependents', () => {
  assert.equal(ARTIFACT_ORDER.length, artifactKeys.length);
  for (const k of artifactKeys)
    for (const d of ARTIFACTS[k].dependsOn)
      assert.ok(ARTIFACT_ORDER.indexOf(d) < ARTIFACT_ORDER.indexOf(k), `${d} before ${k}`);
});

test('138 a change invalidates only what is downstream', () => {
  assert.deepEqual(dependentsOf('render'), []);
  assert.deepEqual(changeImpact('media').invalidates, ['scene_plan', 'render']);
  assert.deepEqual(changeImpact('voice').invalidates, ['voice_approval', 'scene_plan', 'render']);
  const script = changeImpact('script').invalidates;
  assert.ok(!script.includes('topic') && !script.includes('outline'), 'nothing upstream');
  assert.deepEqual(script, [
    'script_approval',
    'voice',
    'voice_approval',
    'media',
    'scene_plan',
    'render',
  ]);
  const topic = changeImpact('topic').invalidates;
  assert.deepEqual(
    topic,
    artifactKeys.filter((k) => k !== 'topic'),
  );
  // media does not touch voice, voice does not touch media or the script
  assert.ok(!changeImpact('media').invalidates.includes('voice'));
  assert.ok(!changeImpact('voice').invalidates.includes('media'));
  assert.ok(!changeImpact('voice').invalidates.includes('script'));
});

test('138 paid regeneration is named before the change', () => {
  assert.equal(changeImpact('media').warning, null);
  assert.deepEqual(changeImpact('media').paid, []);
  const voice = changeImpact('voice');
  assert.deepEqual(
    voice.paid.map((p) => [p.key, p.kind]),
    [['voice', 'tts']],
  );
  assert.match(voice.warning, /speech synthesis \(TTS\)/);
  const script = changeImpact('script');
  assert.deepEqual(
    script.paid.map((p) => p.key),
    ['script', 'voice'],
  );
  assert.match(script.warning, /Voice approval, Media selection, Scene plan, Render out of date/);
  assert.match(script.warning, /text generation \(LLM\) and paid speech synthesis \(TTS\)/);
  const topic = changeImpact('topic');
  assert.deepEqual(
    topic.paid.map((p) => p.key),
    ['outline', 'script', 'voice'],
  );
});

test('138 evaluate: everything current gives a final render', () => {
  const r = evaluateDependencies(all());
  assert.deepEqual(r.stale, []);
  assert.equal(r.finalRender, true);
  assert.ok(r.artifacts.every((a) => a.status === 'current'));
});

test('138 evaluate: a changed script makes the old render stale, never final', () => {
  const r = evaluateDependencies(
    all({ script_approval: { matchesInputs: false, reasons: ['Version 4 is not approved.'] } }),
  );
  assert.equal(r.finalRender, false);
  assert.deepEqual(r.stale, [
    'script_approval',
    'voice',
    'voice_approval',
    'media',
    'scene_plan',
    'render',
  ]);
  const render = r.artifacts.find((a) => a.key === 'render');
  assert.equal(render.cause, 'script_approval');
  assert.match(render.reasons[0], /Made from scene plan that is out of date/);
  const approval = r.artifacts.find((a) => a.key === 'script_approval');
  assert.deepEqual(approval.reasons, ['Version 4 is not approved.']);
  // upstream untouched
  assert.equal(r.artifacts.find((a) => a.key === 'script').status, 'current');
});

test('138 evaluate: a media change leaves voice current', () => {
  const r = evaluateDependencies(all({ media: { matchesInputs: false } }));
  assert.deepEqual(r.stale, ['media', 'scene_plan', 'render']);
  assert.equal(r.artifacts.find((a) => a.key === 'voice_approval').status, 'current');
});

test('138 evaluate: missing inputs; the render itself changed inputs', () => {
  let r = evaluateDependencies(all({ voice_approval: { exists: false } }));
  assert.equal(r.artifacts.find((a) => a.key === 'voice_approval').status, 'missing');
  const plan = r.artifacts.find((a) => a.key === 'scene_plan');
  assert.equal(plan.status, 'stale');
  assert.equal(plan.cause, 'voice_approval');
  assert.match(plan.reasons[0], /voice approval that is missing/);
  r = evaluateDependencies(all({ render: { exists: false } }));
  assert.equal(r.finalRender, false);
  assert.deepEqual(r.stale, []);
  r = evaluateDependencies(
    all({
      render: { matchesInputs: false, reasons: ['Rendered from scene plan v1; v2 is saved.'] },
    }),
  );
  assert.deepEqual(r.stale, ['render']);
  assert.equal(r.finalRender, false);
});
