import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimTiming, dataStand, formatDay, RESEARCH_DATES_VERSION } from '../dist/research-dates.js';
import { ClaimValidationError, parseClaimInput, parseEvidenceInput, periodInOrder } from '../dist/claims.js';

const now = new Date('2026-12-13T12:00:00Z');

test('091: an older measurement series published yesterday is not a new observation', () => {
  const t = claimTiming(
    { kind: 'measurement', observedAt: '2019-01-01', observedUntil: '2023-12-31' },
    [{ publisher: 'Synthetic Journal', publishedAt: '2026-12-12T09:00:00Z' }],
    now,
  );
  assert.equal(t.version, RESEARCH_DATES_VERSION);
  assert.equal(t.timing, 'archival_series');
  assert.ok(t.warnings.includes('old_data_newly_published'));
  assert.equal(t.scriptPhrase, 'older measurement series (2019–2023), published 12 December 2026 — not a new observation');
  assert.equal(t.observation.start, '2019-01-01T00:00:00.000Z');
  assert.equal(t.observation.end, '2023-12-31T00:00:00.000Z');
  assert.ok(t.publicationLagDays > 1000);
});

test('091: a fresh observation is new; a months-old one is recent', () => {
  const fresh = claimTiming(
    { kind: 'measurement', observedAt: '2026-12-10T06:00:00Z' },
    [{ publisher: 'NOAA', publishedAt: '2026-12-10T10:00:00Z' }],
    now,
  );
  assert.equal(fresh.timing, 'new_observation');
  assert.deepEqual(fresh.warnings, []);
  assert.equal(fresh.scriptPhrase, 'observed 10 December 2026');

  const months = claimTiming(
    { kind: 'measurement', observedAt: '2026-06-01', observedUntil: '2026-08-31' },
    [{ publisher: 'NASA', publishedAt: '2026-12-01T00:00:00Z' }],
    now,
  );
  assert.equal(months.timing, 'recent_observation');
  assert.equal(months.scriptPhrase, 'measured June–August 2026, published 1 December 2026');
  assert.ok(months.warnings.includes('old_data_newly_published'));

  // New only if it was also published promptly.
  const late = claimTiming({ kind: 'measurement', observedAt: '2026-12-05' }, [{ publishedAt: '2026-12-12' }], now);
  assert.equal(late.timing, 'new_observation');
});

test('091: undated, forecasts, updates and impossible orders are flagged', () => {
  const undated = claimTiming({ kind: 'measurement', observedAt: null }, [], now);
  assert.equal(undated.timing, 'undated');
  assert.deepEqual(undated.warnings, ['missing_observation_date', 'no_publication_date']);
  assert.match(undated.scriptPhrase, /do not present as current/);

  const forecast = claimTiming({ kind: 'forecast', observedAt: '2027-01-01', observedUntil: '2027-03-31' }, [{ publishedAt: '2026-12-01' }], now);
  assert.equal(forecast.timing, 'forecast');
  assert.equal(forecast.scriptPhrase, 'forecast issued 1 December 2026 for January–March 2027');
  assert.deepEqual(forecast.warnings, []);

  const odd = claimTiming(
    { kind: 'measurement', observedAt: '2026-12-01' },
    [
      { publishedAt: '2026-11-01', updatedAt: '2026-12-05' },
      { publishedAt: '2026-12-02', withdrawn: true, updatedAt: '2027-01-01' },
    ],
    now,
  );
  assert.ok(odd.warnings.includes('publication_before_observation'));
  assert.ok(odd.warnings.includes('updated_after_publication'));
  assert.equal(odd.lastUpdatedAt, '2026-12-05T00:00:00.000Z', 'withdrawn evidence is ignored');
});

test('091: claims and evidence carry period, update and data-as-of dates', () => {
  const c = parseClaimInput({ topicKey: 'c-11111111-2222-4333-8444-555555555555', statement: 'Ice loss averaged 270 Gt per year.', kind: 'measurement', value: 270, unit: 'Gt/yr', observedAt: '2019-01-01', observedUntil: '2023-12-31' });
  assert.equal(c.observedUntil, '2023-12-31T00:00:00.000Z');
  assert.throws(() => parseClaimInput({ topicKey: 'c-11111111-2222-4333-8444-555555555555', statement: 'x', kind: 'event', observedAt: '2024-01-01', observedUntil: '2023-01-01' }), (e) => e instanceof ClaimValidationError && e.fields.join() === 'observedUntil');
  assert.throws(() => parseClaimInput({ topicKey: 'c-11111111-2222-4333-8444-555555555555', statement: 'x', kind: 'event', observedUntil: '2023-01-01' }), ClaimValidationError);
  const e = parseEvidenceInput({ kind: 'primary', url: 'https://example.org/data', publisher: 'P', locator: 'table 2', publishedAt: '2026-12-12', updatedAt: '2026-12-13', dataAsOf: '2023-12-31' });
  assert.deepEqual([e.updatedAt, e.dataAsOf], ['2026-12-13T00:00:00.000Z', '2023-12-31T00:00:00.000Z']);
  assert.equal(periodInOrder({ observedAt: '2026-01-01', observedUntil: null }), true);
});

test('091: data stand for script and credits', () => {
  const stand = dataStand([
    { publisher: 'NOAA National Hurricane Center', publishedAt: '2026-10-28T10:00:00Z', dataAsOf: '2026-10-29T00:00:00Z' },
    { publisher: 'NOAA National Hurricane Center', publishedAt: '2026-10-27T10:00:00Z' },
    { publisher: 'NASA Earth Observatory', publishedAt: '2026-10-30T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z' },
    { publisher: 'Withdrawn Blog', publishedAt: '2026-12-01T00:00:00Z', withdrawn: true },
  ]);
  assert.deepEqual(stand, {
    asOf: '2026-11-02T00:00:00.000Z',
    lines: ['NASA Earth Observatory — data as of 2 November 2026', 'NOAA National Hurricane Center — data as of 29 October 2026'],
  });
  assert.deepEqual(dataStand([]), { asOf: null, lines: [] });
  assert.equal(formatDay('2026-02-03T23:59:00Z'), '3 February 2026');
});
