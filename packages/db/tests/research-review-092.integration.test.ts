import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { parseClaimInput, parseEvidenceInput } from '@bluedotatlas/core/claims';
import {
  addEvidence,
  ClaimRuleError,
  createClaim,
  listClaims,
  migrateDatabase,
  openDatabase,
  updateClaim,
  withdrawEvidence,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const evidence = (over: Record<string, unknown>) =>
  parseEvidenceInput({
    kind: 'secondary',
    url: 'https://news.example.org/' + randomUUID(),
    publisher: 'Daily News',
    locator: 'paragraph 2',
    ...over,
  });

test('092: spectacular claims are never accepted on reports alone', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const topicKey = 'c-' + randomUUID();
  try {
    // Synthetic statements and sources written for this test.
    const wild = await createClaim(
      conn,
      parseClaimInput({
        topicKey,
        statement: 'The glacier saw an unprecedented, record collapse.',
        kind: 'event',
      }),
    );
    assert.deepEqual(wild.review.spectacular, ['record', 'unprecedented', 'collapse']);
    let reviewed = await addEvidence(conn, wild.id, evidence({}));
    reviewed = await addEvidence(conn, wild.id, evidence({ publisher: 'Other Paper' }));
    assert.equal(reviewed.review.verdict, 'blocked');
    await assert.rejects(
      updateClaim(conn, wild.id, { status: 'supported' }),
      (e) => e instanceof ClaimRuleError && e.issues.includes('spectacular_without_primary'),
    );
    const primary = await addEvidence(
      conn,
      wild.id,
      evidence({ kind: 'primary', publisher: 'Glacier Survey', locator: 'Table 3' }),
    );
    const supported = await updateClaim(conn, wild.id, { status: 'supported', confidence: 'high' });
    assert.equal(supported.review.verdict, 'confirmed', 'primary + independent publishers');
    // Withdrawing the primary source drops it back to unverified and blocked.
    const primaryId = primary.evidence.find((e) => e.kind === 'primary')!.id;
    const back = await withdrawEvidence(conn, wild.id, primaryId);
    assert.equal(back.status, 'unverified');
    assert.equal(back.review.verdict, 'blocked');

    // Differing figures are shown per source.
    const sst = await createClaim(
      conn,
      parseClaimInput({
        topicKey,
        statement: 'Sea surface temperature reached 30.2 °C.',
        kind: 'measurement',
        value: 30.2,
        unit: '°C',
        observedAt: '2026-08-01T00:00:00Z',
      }),
    );
    await addEvidence(
      conn,
      sst.id,
      evidence({ kind: 'primary', publisher: 'Ocean Agency', reportedValue: 30.2 }),
    );
    const withModel = await addEvidence(
      conn,
      sst.id,
      evidence({ publisher: 'Model Group', reportedValue: 28.1, stance: 'qualifies' }),
    );
    const final = await updateClaim(conn, withModel.id, { status: 'supported' });
    assert.equal(final.review.verdict, 'qualified');
    assert.deepEqual(final.review.differences, [
      'Model Group (secondary) reports 28.1 °C, the claim uses 30.2 °C',
    ]);
    assert.equal(final.evidence[1]!.reportedValue, 28.1);

    const list = await listClaims(conn, { topicKey });
    assert.deepEqual(list.review.counts, { confirmed: 0, qualified: 1, unclear: 0, blocked: 1 });
    assert.deepEqual(list.review.blocked, [wild.id]);
    assert.deepEqual(list.review.withDifferences, [sst.id]);
  } finally {
    await conn.pool.query('DELETE FROM claims WHERE topic_key = $1', [topicKey]);
    await conn.pool.end();
  }
});
