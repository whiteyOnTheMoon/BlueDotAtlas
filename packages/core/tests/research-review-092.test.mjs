// Roadmap 092: research review labels. Statements and sources are synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClaimValidationError, parseEvidenceInput, statusChangeProblems } from '../dist/claims.js';
import { reviewClaim, reviewSummary, spectacularSignals } from '../dist/research-review.js';

const claim = (over = {}) => ({
  statement: 'Sea surface temperature reached 30.2 °C.',
  keyFigure: true,
  value: 30.2,
  unit: '°C',
  status: 'supported',
  confidence: 'high',
  uncertaintyNote: null,
  ...over,
});
const ev = (over = {}) => ({
  kind: 'primary',
  stance: 'supports',
  publisher: 'Ocean Agency',
  ...over,
});

test('092: spectacular wording is recognised', () => {
  assert.deepEqual(spectacularSignals('Hottest ever day, a record unprecedented in history'), [
    'record',
    'unprecedented',
    'ever',
    'in history',
  ]);
  assert.deepEqual(spectacularSignals('Ice sheet collapse is irreversible'), [
    'collapse',
    'irreversible',
  ]);
  assert.deepEqual(spectacularSignals('Rainfall reached 410 mm in 48 hours.'), []);
  assert.deepEqual(
    spectacularSignals('A recorded 3.1 m surge'),
    [],
    '"recorded" alone is not "record"',
  );
});

test('092: an unsupported spectacular statement is blocked, never confirmed', () => {
  const s = claim({
    statement: 'The ocean is the hottest ever recorded, an unprecedented collapse.',
    keyFigure: false,
    value: null,
    status: 'unverified',
  });
  const news = [
    ev({ kind: 'secondary', publisher: 'Daily News' }),
    ev({ kind: 'secondary', publisher: 'Other Paper' }),
  ];
  const r = reviewClaim(s, news);
  assert.equal(r.verdict, 'blocked');
  assert.equal(r.label, 'blockiert');
  assert.equal(r.reasons[0].code, 'spectacular_without_primary');
  // The service refuses to mark it supported on secondary reports.
  assert.deepEqual(statusChangeProblems({ ...s, status: 'supported' }, news), [
    'spectacular_without_primary',
  ]);
  // One primary source: no longer blocked, but only qualified until a second publisher.
  const withPrimary = [ev({ publisher: 'Ocean Agency' })];
  assert.deepEqual(statusChangeProblems({ ...s, status: 'supported' }, withPrimary), []);
  const one = reviewClaim({ ...s, status: 'supported' }, withPrimary);
  assert.equal(one.verdict, 'qualified');
  assert.deepEqual(
    one.reasons.map((x) => x.code),
    ['spectacular_single_source'],
  );
  const two = reviewClaim({ ...s, status: 'supported' }, [
    ...withPrimary,
    ev({ kind: 'secondary', publisher: 'Independent Lab' }),
  ]);
  assert.equal(two.verdict, 'confirmed');
});

test('092: four labels', () => {
  assert.equal(reviewClaim(claim(), [ev()]).verdict, 'confirmed');
  assert.equal(reviewClaim(claim({ status: 'unverified' }), [ev()]).verdict, 'unclear');
  assert.equal(
    reviewClaim(claim({ keyFigure: false, status: 'unverified' }), [ev({ kind: 'secondary' })])
      .reasons.map((r) => r.code)
      .join(),
    'not_reviewed,secondary_only',
  );
  assert.equal(
    reviewClaim(claim({ status: 'uncertain', uncertaintyNote: 'Single buoy.' }), []).verdict,
    'unclear',
  );
  assert.equal(
    reviewClaim(claim({ status: 'refuted' }), [ev({ stance: 'contradicts' })]).verdict,
    'blocked',
  );
  assert.equal(reviewClaim(claim(), []).verdict, 'blocked', 'key figure without primary');
  assert.equal(reviewClaim(claim({ confidence: 'low' }), [ev()]).verdict, 'qualified');
  assert.equal(
    reviewClaim(claim(), [ev(), ev({ stance: 'qualifies', publisher: 'Uni' })]).verdict,
    'qualified',
  );
});

test('092: contradictions are shown; unresolved ones block', () => {
  const evidence = [
    ev(),
    ev({ kind: 'primary', stance: 'contradicts', publisher: 'Second Agency' }),
  ];
  const open = reviewClaim(claim(), evidence);
  assert.equal(open.verdict, 'blocked');
  assert.match(open.reasons[0].detail, /Second Agency/);
  const marked = reviewClaim(
    claim({ status: 'disputed', uncertaintyNote: 'Agencies use different baselines.' }),
    evidence,
  );
  assert.equal(marked.verdict, 'qualified');
  assert.deepEqual(
    marked.reasons.map((r) => r.code),
    ['disputed', 'contradicting_source'],
  );
  assert.match(marked.reasons[1].detail, /1 supporting, 1 contradicting/);
});

test('092: differing figures are listed, small rounding is not', () => {
  const close = reviewClaim(claim(), [
    ev({ reportedValue: 30.2 }),
    ev({ publisher: 'B', kind: 'secondary', reportedValue: 30.0 }),
  ]);
  assert.equal(close.verdict, 'confirmed');
  assert.deepEqual(close.differences, []);
  const far = reviewClaim(claim(), [
    ev({ reportedValue: 30.2 }),
    ev({ publisher: 'Model Group', kind: 'secondary', reportedValue: 28.1 }),
  ]);
  assert.equal(far.verdict, 'qualified');
  assert.deepEqual(far.differences, [
    'Model Group (secondary) reports 28.1 °C, the claim uses 30.2 °C',
  ]);
  assert.deepEqual(far.spread, { min: 28.1, max: 30.2, relative: 0.07 });
  assert.equal(far.reasons[0].code, 'figures_differ');
  // Withdrawn evidence does not count.
  assert.equal(
    reviewClaim(claim(), [ev(), ev({ publisher: 'X', reportedValue: 10, withdrawn: true })])
      .verdict,
    'confirmed',
  );
});

test('092: summary and reported value parsing', () => {
  const s = reviewSummary([
    { id: 'a', review: reviewClaim(claim(), [ev()]) },
    { id: 'b', review: reviewClaim(claim(), []) },
  ]);
  assert.deepEqual(s.counts, { confirmed: 1, qualified: 0, unclear: 0, blocked: 1 });
  assert.deepEqual(s.blocked, ['b']);
  const base = {
    kind: 'primary',
    url: 'https://data.example.org/a',
    publisher: 'P',
    locator: 'Table 1',
  };
  assert.equal(parseEvidenceInput({ ...base, reportedValue: 28.1 }).reportedValue, 28.1);
  assert.equal(parseEvidenceInput(base).reportedValue, null);
  assert.throws(
    () => parseEvidenceInput({ ...base, reportedValue: '28' }),
    (e) => e instanceof ClaimValidationError && e.fields.includes('reportedValue'),
  );
});

test('096: superlative with "ever" a few words later is spectacular', () => {
  assert.deepEqual(spectacularSignals('the wettest storm ever recorded'), ['ever']);
  assert.deepEqual(spectacularSignals('the largest ice shelf ever observed'), ['ever']);
  assert.deepEqual(spectacularSignals('the hottest day of the summer so far, ever since'), []);
});
