// Roadmap 111: dramaturgy template budgets come from material, never from the 8–10 minute target.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPT_SECTIONS, SCRIPT_TEMPLATE, planScriptStructure } from '../dist/script-template.js';

test('111: template covers the six sections with purpose and limits', () => {
  assert.deepEqual(SCRIPT_TEMPLATE.map((s) => s.key), [...SCRIPT_SECTIONS]);
  for (const s of SCRIPT_TEMPLATE) {
    assert.ok(s.purpose.length > 20);
    assert.ok(s.minSeconds <= s.maxSeconds);
  }
});

test('111: rich material gives a long-form plan within section caps', () => {
  const p = planScriptStructure({ hook: 1, context: 3, event: 6, science: 4, consequences: 4 });
  assert.equal(p.format, 'long_form');
  assert.ok(p.totalSeconds >= 480 && p.totalSeconds <= 685);
  for (const s of p.sections) assert.ok(s.seconds <= SCRIPT_TEMPLATE.find((t) => t.key === s.key).maxSeconds);
  assert.equal(p.issues.length, 0);
});

test('111: thin material gives a short film, not padding', () => {
  const p = planScriptStructure({ hook: 1, context: 1, event: 4, consequences: 1 });
  assert.equal(p.format, 'short_form');
  assert.ok(p.totalSeconds < 480);
  assert.equal(p.sections.find((s) => s.key === 'science').included, false);
  assert.match(p.warnings.join(' '), /do not pad/);
  // Same material, same plan: no stretching towards the target.
  assert.equal(planScriptStructure({ hook: 1, context: 1, event: 4, consequences: 1 }).totalSeconds, p.totalSeconds);
});

test('111: missing required material rejects the topic', () => {
  const p = planScriptStructure({ hook: 0, context: 1, event: 1 });
  assert.equal(p.format, 'reject');
  assert.ok(p.issues.some((i) => i.startsWith('Hook')));
  assert.ok(p.issues.some((i) => i.startsWith('Event')));
});

test('111: very long material is capped and flagged over ten minutes', () => {
  const p = planScriptStructure({ hook: 5, context: 9, event: 20, science: 20, consequences: 20 });
  assert.equal(p.format, 'long_form');
  assert.ok(p.totalSeconds > 600);
  assert.match(p.warnings.join(' '), /written reason/);
  assert.ok(p.sections.find((s) => s.key === 'event').notes[0].includes('capped'));
});

test('111: words follow the measured narration pace', () => {
  const p = planScriptStructure({ hook: 1, context: 1, event: 2 }, { wordsPerSecond: 2 });
  for (const s of p.sections) assert.equal(s.words, s.seconds * 2);
});
