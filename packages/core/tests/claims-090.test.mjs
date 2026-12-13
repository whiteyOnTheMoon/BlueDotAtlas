import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assessClaim,
  ClaimValidationError,
  evidenceReadiness,
  parseClaimInput,
  parseClaimPatch,
  parseEvidenceInput,
  statusChangeProblems,
} from '../dist/claims.js';

const topicKey = 'c-11111111-2222-4333-8444-555555555555';
const fields = (fn) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof ClaimValidationError);
    return e.fields.sort();
  }
  assert.fail('expected a validation error');
};

test('090: claims parse with defaults; measurements are key figures and need a value', () => {
  const c = parseClaimInput({ topicKey, statement: 'Central pressure fell to 902 hPa.', kind: 'measurement', value: 902, unit: 'hPa', observedAt: '2026-10-28T06:00:00Z' });
  assert.deepEqual(c, {
    topicKey,
    projectId: null,
    statement: 'Central pressure fell to 902 hPa.',
    kind: 'measurement',
    keyFigure: true,
    value: 902,
    unit: 'hPa',
    observedAt: '2026-10-28T06:00:00.000Z',
    observedUntil: null,
    status: 'unverified',
    confidence: 'low',
    uncertaintyNote: null,
  });
  assert.equal(parseClaimInput({ topicKey, statement: 'The storm formed east of Barbados.', kind: 'event' }).keyFigure, false);
  assert.equal(parseClaimInput({ topicKey, statement: 'x', kind: 'measurement', value: 1, keyFigure: false }).keyFigure, false);
  assert.deepEqual(fields(() => parseClaimInput({ topicKey, statement: 'No value', kind: 'measurement' })), ['value']);
  assert.deepEqual(fields(() => parseClaimInput({ statement: 'No topic', kind: 'event' })), ['topicKey']);
  assert.deepEqual(
    fields(() => parseClaimInput({ topicKey: 'x', statement: '', kind: 'rumour', value: 'big', unit: 'a'.repeat(41), observedAt: '2026-13-40', status: 'true', confidence: 'certain', extra: 1 })),
    ['confidence', 'kind', 'observedAt', 'statement', 'status', 'topicKey', 'unit', 'unknownField', 'value'],
  );
  assert.deepEqual(parseClaimPatch({ status: 'uncertain', uncertaintyNote: 'Only one aircraft pass.' }), { status: 'uncertain', uncertaintyNote: 'Only one aircraft pass.' });
  assert.deepEqual(fields(() => parseClaimPatch({})), ['unknownField']);
  assert.deepEqual(fields(() => parseClaimPatch({ kind: 'event' })), ['unknownField']);
});

test('090: evidence needs a source, publisher and exact locator', () => {
  const e = parseEvidenceInput({ kind: 'primary', url: 'https://www.nhc.noaa.gov/archive/2026/al13/al132026.update.10281200.shtml', publisher: 'NOAA National Hurricane Center', locator: 'Tropical Cyclone Update, 2nd paragraph', excerpt: 'minimum central pressure 902 mb', publishedAt: '2026-10-28' });
  assert.equal(e.stance, 'supports');
  assert.equal(e.publishedAt, '2026-10-28T00:00:00.000Z');
  assert.equal(e.newsItemId, null);
  assert.deepEqual(
    fields(() => parseEvidenceInput({ kind: 'tertiary', stance: 'likes', url: 'javascript:alert(1)', publisher: '', locator: '', excerpt: 'x'.repeat(501), newsItemId: 'nope' })),
    ['excerpt', 'kind', 'locator', 'newsItemId', 'publisher', 'stance', 'url'],
  );
  assert.deepEqual(fields(() => parseEvidenceInput({ kind: 'primary', url: 'https://user:pw@example.org/', publisher: 'P', locator: 'L' })), ['url']);
});

test('090: key figures need primary evidence or a visible uncertainty marker', () => {
  const key = { keyFigure: true, status: 'unverified', uncertaintyNote: null };
  const secondary = { kind: 'secondary', stance: 'supports' };
  const primary = { kind: 'primary', stance: 'supports' };
  const contra = { kind: 'primary', stance: 'contradicts' };

  assert.deepEqual(assessClaim(key, []), { marker: 'needs_evidence', primarySupport: 0, secondarySupport: 0, contradictions: 0, issues: ['key_figure_without_primary'], meetsEvidenceRule: false });
  assert.equal(assessClaim(key, [secondary]).marker, 'secondary_only');
  assert.equal(assessClaim(key, [secondary]).meetsEvidenceRule, false);
  assert.equal(assessClaim(key, [primary]).marker, 'primary_backed');
  assert.equal(assessClaim(key, [primary]).meetsEvidenceRule, true);
  assert.equal(assessClaim(key, [{ ...primary, withdrawn: true }]).meetsEvidenceRule, false, 'withdrawn evidence does not count');
  const uncertain = { keyFigure: true, status: 'uncertain', uncertaintyNote: 'Single estimate from one aircraft pass.' };
  assert.equal(assessClaim(uncertain, [secondary]).marker, 'uncertain');
  assert.equal(assessClaim(uncertain, [secondary]).meetsEvidenceRule, true);
  assert.deepEqual(assessClaim({ ...uncertain, uncertaintyNote: null }, []).issues, ['key_figure_without_primary', 'uncertain_without_note']);
  assert.equal(assessClaim(key, [primary, contra]).marker, 'contradicted');
  assert.ok(assessClaim(key, [primary, contra]).issues.includes('contradicted'));
  assert.equal(assessClaim({ keyFigure: false, status: 'unverified', uncertaintyNote: null }, []).meetsEvidenceRule, true);

  // Status changes that would hide missing evidence are blocked.
  assert.deepEqual(statusChangeProblems({ ...key, status: 'supported' }, [secondary]), ['key_figure_without_primary']);
  assert.deepEqual(statusChangeProblems({ ...key, status: 'supported' }, []), ['supported_without_evidence']);
  assert.deepEqual(statusChangeProblems({ ...key, status: 'supported' }, [primary]), []);
  assert.deepEqual(statusChangeProblems({ keyFigure: false, status: 'supported', uncertaintyNote: null }, [secondary]), []);
  assert.deepEqual(statusChangeProblems({ ...key, status: 'disputed' }, []), ['uncertain_without_note']);
  assert.deepEqual(statusChangeProblems({ ...key, status: 'refuted' }, [primary]), ['refuted_without_contradiction']);

  const readiness = evidenceReadiness([
    { id: 'a', keyFigure: true, assessment: assessClaim(key, [primary]) },
    { id: 'b', keyFigure: true, assessment: assessClaim(key, [secondary]) },
    { id: 'c', keyFigure: false, assessment: assessClaim({ keyFigure: false, status: 'unverified', uncertaintyNote: null }, []) },
    { id: 'd', keyFigure: true, assessment: assessClaim(uncertain, []) },
  ]);
  assert.deepEqual(readiness, { keyFigures: 3, ready: false, missing: ['b'] });
});
