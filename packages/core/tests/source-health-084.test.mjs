import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedFormatChanged, nextFetchAfter, sourceHealthState } from '../dist/sources.js';

const now = new Date('2026-12-13T12:00:00Z');
const ago = (min) => new Date(now.getTime() - min * 60_000).toISOString();
const base = { active: true, fetchIntervalMinutes: 60, lastSuccessAt: ago(30), lastAttemptAt: ago(30), failureCount: 0 };

test('084: health states', () => {
  assert.equal(sourceHealthState(base, now), 'ok');
  assert.equal(sourceHealthState({ ...base, active: false, failureCount: 3 }, now), 'inactive');
  assert.equal(sourceHealthState({ ...base, failureCount: 1 }, now), 'failing');
  assert.equal(sourceHealthState({ ...base, lastSuccessAt: ago(181), lastAttemptAt: ago(181) }, now), 'overdue');
  assert.equal(sourceHealthState({ ...base, lastSuccessAt: ago(179), lastAttemptAt: ago(179) }, now), 'ok');
  assert.equal(sourceHealthState({ ...base, lastSuccessAt: null, lastAttemptAt: null }, now), 'never');
  assert.equal(sourceHealthState({ ...base, lastSuccessAt: null, lastAttemptAt: ago(5) }, now), 'never');
  assert.equal(sourceHealthState({ ...base, lastSuccessAt: null, lastAttemptAt: ago(500) }, now), 'overdue');
});

test('084: a feed format change is detected between the two newest successful runs', () => {
  const ok = (feedFormat) => ({ outcome: 'ok', feedFormat });
  assert.deepEqual(feedFormatChanged([ok('atom'), { outcome: 'failed', feedFormat: null }, ok('rss2')]), { from: 'rss2', to: 'atom' });
  assert.equal(feedFormatChanged([ok('rss2'), ok('rss2'), ok('atom')]), null, 'only the newest change counts');
  assert.equal(feedFormatChanged([ok('rss2')]), null);
  assert.equal(feedFormatChanged([{ outcome: 'not_modified', feedFormat: null }, ok('atom')]), null);
});

test('083: next fetch time with back-off', () => {
  const minutes = (d) => (d.getTime() - now.getTime()) / 60_000;
  assert.equal(minutes(nextFetchAfter(now, 60, 'ok', 0)), 60);
  assert.equal(minutes(nextFetchAfter(now, 60, 'not_modified', 0)), 60);
  assert.equal(minutes(nextFetchAfter(now, 60, 'skipped', 0)), 60);
  assert.equal(minutes(nextFetchAfter(now, 60, 'failed', 1)), 120);
  assert.equal(minutes(nextFetchAfter(now, 60, 'failed', 3)), 480);
  assert.equal(minutes(nextFetchAfter(now, 60, 'failed', 9)), 960);
  assert.equal(minutes(nextFetchAfter(now, 600, 'failed', 4)), 1440);
  assert.equal(minutes(nextFetchAfter(now, 15, 'failed', 1, 7200)), 120);
  assert.equal(minutes(nextFetchAfter(now, 15, 'failed', 1, 999_999)), 1440);
});
