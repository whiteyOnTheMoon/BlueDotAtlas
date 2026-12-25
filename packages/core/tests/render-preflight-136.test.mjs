// Roadmap 136: RenderPreflight. Data is synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PREFLIGHT_KEYS, RENDER_BUDGET, renderPreflight } from '../dist/render-preflight.js';

const medium = (over = {}) => ({
  id: 'm-1',
  title: 'Synthetic clip',
  kind: 'video',
  rights: 'approved',
  file: 'ready',
  width: 1920,
  height: 1080,
  ...over,
});
const facts = (over = {}) => ({
  script: { exists: true, approved: true, reasons: [], snapshotVersion: 2 },
  factCheck: { openIssues: 0, warnings: 0 },
  snapshot: { latestVersion: 2, liveChanged: false, changes: [] },
  narration: { current: true, reasons: [], durationSeconds: 540 },
  scenePlan: { ready: true, scenes: 12, gaps: 0, saved: true, upToDate: true },
  media: [medium()],
  spend: { monthEur: 3, capEur: 25 },
  ...over,
});
const item = (p, key) => p.items.find((i) => i.key === key);

test('136 all nine items pass: ready, estimate from the 061 benchmark', () => {
  const p = renderPreflight(facts());
  assert.deepEqual(
    p.items.map((i) => i.key),
    [...PREFLIGHT_KEYS],
  );
  assert.ok(p.items.every((i) => i.status === 'pass' && i.required));
  assert.equal(p.ready, true);
  assert.deepEqual(p.estimate, { filmMinutes: 9, renderMinutes: Math.ceil(9 * 11.9) });
});

test('136 every red required item blocks with a reason and a step', () => {
  const cases = [
    ['claims', { factCheck: { openIssues: 2, warnings: 0 } }, /2 open fact-check/],
    [
      'freshness',
      { script: { exists: true, approved: true, reasons: [], snapshotVersion: 1 } },
      /snapshot v1/,
    ],
    [
      'script_approval',
      { script: { exists: true, approved: false, reasons: [], snapshotVersion: 2 } },
      /not approved/,
    ],
    ['rights', { media: [medium({ rights: 'pending' })] }, /not cleared/],
    ['files', { media: [medium({ file: 'missing' })] }, /missing/],
    ['files', { media: [medium({ file: 'pending' })] }, /not in the media cache/],
    [
      'tts',
      { narration: { current: false, reasons: ['The script changed'], durationSeconds: null } },
      /script changed/,
    ],
    [
      'coverage',
      { scenePlan: { ready: false, scenes: 12, gaps: 3, saved: true, upToDate: false } },
      /3 gap/,
    ],
    [
      'coverage',
      { scenePlan: { ready: true, scenes: 12, gaps: 0, saved: false, upToDate: false } },
      /not saved/,
    ],
    [
      'coverage',
      { scenePlan: { ready: true, scenes: 12, gaps: 0, saved: true, upToDate: false } },
      /out of date/,
    ],
    [
      'budget',
      { narration: { current: true, reasons: [], durationSeconds: 40 * 60 } },
      /exceeds the 360 min/,
    ],
    ['budget', { spend: { monthEur: 25, capEur: 25 } }, /used up/],
  ];
  for (const [key, over, reason] of cases) {
    const p = renderPreflight(facts(over));
    const i = item(p, key);
    assert.equal(i.status, 'fail', key);
    assert.match(i.reasons.join(' '), reason, key);
    assert.ok(i.step >= 1 && i.step <= 7);
    assert.equal(p.ready, false, key);
    assert.ok(p.blocking >= 1);
  }
});

test('136 warnings do not block', () => {
  const p = renderPreflight(
    facts({
      factCheck: { openIssues: 0, warnings: 1 },
      snapshot: { latestVersion: 2, liveChanged: true, changes: ['New report: X'] },
      media: [
        medium({ width: 1280, height: 720 }),
        medium({ id: 'm-2', width: 1440, height: 1080 }),
      ],
      spend: { monthEur: 21, capEur: 25 },
    }),
  );
  assert.equal(p.ready, true);
  assert.equal(item(p, 'freshness').status, 'warn');
  assert.match(item(p, 'freshness').reasons[0], /New report: X/);
  assert.equal(item(p, 'format').status, 'warn');
  assert.match(item(p, 'format').reasons.join(' '), /upscaled.*cropped/);
  assert.equal(item(p, 'budget').status, 'warn');
  assert.equal(item(p, 'claims').status, 'warn');
  assert.equal(p.warnings, 4);
});

test('136 nothing yet: no script, no plan, no narration', () => {
  const p = renderPreflight(
    facts({
      script: { exists: false, approved: false, reasons: [], snapshotVersion: null },
      factCheck: null,
      snapshot: { latestVersion: null, liveChanged: false, changes: [] },
      narration: { current: false, reasons: [], durationSeconds: null },
      scenePlan: null,
      media: [],
    }),
  );
  assert.equal(p.ready, false);
  for (const key of ['claims', 'freshness', 'script_approval', 'tts', 'coverage', 'budget'])
    assert.equal(item(p, key).status, 'fail', key);
  // Without a saved plan there are no media to check yet.
  for (const key of ['rights', 'files', 'format']) assert.equal(item(p, key).status, 'pass', key);
  assert.equal(p.estimate, null);
  assert.equal(RENDER_BUDGET.maxRenderMinutes, 360);
});

test('159: a small picture is a warning, not a blocker', () => {
  const r = renderPreflight(facts({ media: [medium({ width: 640, height: 360 })] }));
  const item = r.items.find((i) => i.key === 'format');
  assert.equal(item.status, 'warn');
  assert.match(item.reasons.join(' '), /below 1280×720.*look soft/);
  assert.equal(r.ready, true);
});
