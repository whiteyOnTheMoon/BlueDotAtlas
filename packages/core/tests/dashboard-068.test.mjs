import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalLevel, lastChanged, renderTempo, topicFromBrief } from '../dist/dashboard.js';

test('approval level climbs the ladder only without gaps; published wins', () => {
  const a = (scope, status = 'approved') => ({ scope, status });
  assert.equal(approvalLevel([]), 'none');
  assert.equal(approvalLevel([a('script')]), 'script');
  assert.equal(approvalLevel([a('script'), a('rights'), a('render'), a('publish')]), 'publish');
  assert.equal(approvalLevel([a('publish')]), 'none', 'no skipping');
  assert.equal(approvalLevel([a('script'), a('rights', 'pending')]), 'script');
  assert.equal(approvalLevel([a('script'), a('rights', 'rejected')]), 'script');
  assert.equal(approvalLevel([], [{ status: 'published' }]), 'published');
});

test('render tempo: none, queue/progress/failure, minutes per film minute', () => {
  assert.deepEqual(renderTempo(null), { state: 'none', label: 'No render yet' });
  const job = (status, progressPct, startedAt = null, finishedAt = null) => ({
    status,
    progressPct,
    startedAt,
    finishedAt,
  });
  assert.equal(renderTempo(job('queued', 0)).label, 'Render queued');
  assert.equal(renderTempo(job('running', 42.4)).label, 'Rendering · 42 %');
  assert.equal(renderTempo(job('failed', 67)).label, 'Render failed at 67 %');
  const s = new Date('2026-12-04T00:00:00Z');
  const done = job('succeeded', 100, s, new Date(s.getTime() + 115 * 60000));
  // 061 benchmark: 115 min for a 9.68-min film ≈ 11.9 min per film minute.
  assert.equal(renderTempo(done, 9.68 * 60000).label, '11.9 min per film minute');
  assert.equal(renderTempo(done).label, 'Rendered in 115 min');
  assert.equal(renderTempo(job('succeeded', 100)).label, 'Rendered');
});

test('topic is the first non-empty brief line, bounded', () => {
  assert.equal(topicFromBrief(undefined), null);
  assert.equal(topicFromBrief('  \n \n'), null);
  assert.equal(topicFromBrief('\n  Hurricanes  \nmore'), 'Hurricanes');
  assert.equal(topicFromBrief('x'.repeat(200)).length, 120);
});

test('last changed picks the newest valid date', () => {
  const d = (s) => new Date(s);
  assert.equal(
    lastChanged(d('2026-01-01'), null, d('2026-03-01'), undefined).toISOString(),
    '2026-03-01T00:00:00.000Z',
  );
  assert.throws(() => lastChanged(null));
});
