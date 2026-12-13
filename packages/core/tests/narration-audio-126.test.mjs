// Roadmap 126: narration plan – order, pronunciation, cache inputs and changed scenes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedSections, planNarration } from '../dist/narration-audio.js';

const seg = (id, text) => ({ id, text, sourceRefs: [], expectedDurationSeconds: 4, visualIntent: null, animationIntent: null });
const doc = (s4 = 'Warm water is its fuel.') => ({
  sections: [
    { id: 's-hook', segments: [seg('g1', 'NOAA saw winds rise by 100 km/h.'), seg('g2', 'Nobody expected it.')] },
    { id: 's-science', segments: [seg('g3', s4)] },
    { id: 's-end', segments: [seg('g4', 'Warm water makes storms stronger.')] },
  ],
});
const provider = { id: 'gemini', model: 'm' };
const settings = { voiceId: 'Kore', language: 'en', speed: 1, style: 'calm' };

test('126: the plan lists every segment in order as the voice receives it', () => {
  const plan = planNarration(doc(), provider, settings, []);
  assert.deepEqual(plan.map((p) => [p.index, p.segmentId]), [[0, 'g1'], [1, 'g2'], [2, 'g3'], [3, 'g4']]);
  assert.equal(plan[0].spokenText, 'Noah saw winds rise by 100 kilometres per hour.');
  assert.equal(new Set(plan.map((p) => p.cacheInput)).size, 4);
});

test('126: acceptance – editing one scene changes only that scene', () => {
  const before = planNarration(doc(), provider, settings, []);
  const after = planNarration(doc('Warm surface water feeds the storm.'), provider, settings, []);
  assert.deepEqual(changedSections(before, after), ['s-science']);
  const same = after.filter((p, i) => p.cacheInput === before[i].cacheInput).map((p) => p.segmentId);
  assert.deepEqual(same, ['g1', 'g2', 'g4']);
});

test('126: voice, pace, delivery and pronunciation rules change the keys', () => {
  const base = planNarration(doc(), provider, settings, []);
  for (const other of [
    planNarration(doc(), provider, { ...settings, voiceId: 'Charon' }, []),
    planNarration(doc(), provider, { ...settings, speed: 1.05 }, []),
    planNarration(doc(), provider, { ...settings, style: 'bright' }, []),
    planNarration(doc(), { ...provider, model: 'm2' }, settings, []),
  ])
    assert.deepEqual(changedSections(base, other), ['s-hook', 's-science', 's-end']);
  const rule = planNarration(doc(), provider, settings, [{ term: 'NOAA', say: 'N O A A', kind: 'agency' }]);
  assert.deepEqual(changedSections(base, rule), ['s-hook'], 'a pronunciation override touches only scenes using the term');
});
