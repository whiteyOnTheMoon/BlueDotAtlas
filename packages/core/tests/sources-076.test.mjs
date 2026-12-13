import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceWarnings, sourceWarningCodes } from '../dist/sources.js';

const now = new Date('2026-12-13T12:00:00Z');
const base = {
  kind: 'rss',
  baseUrl: 'https://feeds.example.org/a.rss',
  apiKey: { status: 'none', ref: null },
  active: true,
  fetchIntervalMinutes: 60,
  lastSuccessAt: '2026-12-13T11:30:00Z',
};
const codes = (s) => sourceWarnings(s, now).map((w) => w.code);

test('076: a healthy active source only carries the "live test not connected" note', () => {
  assert.deepEqual(codes(base), ['fetch_not_connected']);
});

test('076: warnings explain inactive, missing key, http, never fetched and overdue', () => {
  assert.deepEqual(codes({ ...base, active: false }), ['inactive', 'fetch_not_connected']);
  assert.deepEqual(codes({ ...base, kind: 'api', active: false }), [
    'inactive',
    'api_key_missing',
    'fetch_not_connected',
  ]);
  assert.deepEqual(codes({ ...base, baseUrl: 'http://feeds.example.org/a.rss' }), [
    'insecure_http',
    'fetch_not_connected',
  ]);
  assert.deepEqual(codes({ ...base, lastSuccessAt: null }), ['never_fetched', 'fetch_not_connected']);
  assert.deepEqual(codes({ ...base, lastSuccessAt: '2026-12-13T08:59:00Z' }), [
    'overdue',
    'fetch_not_connected',
  ]);
  // exactly three intervals is not yet overdue
  assert.deepEqual(codes({ ...base, lastSuccessAt: '2026-12-13T09:00:00Z' }), ['fetch_not_connected']);
});

test('078: built-in sources with a live test do not get the "not connected" note', () => {
  assert.deepEqual(sourceWarnings(base, now, { liveTest: true }), []);
  assert.deepEqual(sourceWarnings({ ...base, active: false }, now, { liveTest: true }).map((w) => w.code), ['inactive']);
});

test('076: every warning is a known code with a readable sentence and a level', () => {
  const all = sourceWarnings(
    { ...base, kind: 'api', baseUrl: 'http://x.example.org/', active: true, lastSuccessAt: null },
    now,
  );
  for (const w of all) {
    assert.ok(sourceWarningCodes.includes(w.code));
    assert.ok(['info', 'warning'].includes(w.level));
    assert.match(w.message, /^[A-Z].{20,}[.)]$/);
  }
});
