import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  ClaimValidationError,
  parseClaimInput,
  parseEvidenceInput,
} from '@bluedotatlas/core/claims';
import {
  addEvidence,
  createClaim,
  listClaims,
  migrateDatabase,
  openDatabase,
  updateClaim,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

test('091: observation, publication and update dates stay apart', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const topicKey = 'c-' + randomUUID();
  try {
    // Synthetic statements and sources written for this test.
    const fresh = await createClaim(
      conn,
      parseClaimInput({
        topicKey,
        statement: 'Rainfall reached 410 mm in 48 hours.',
        kind: 'measurement',
        value: 410,
        unit: 'mm',
        observedAt: daysAgo(4),
        observedUntil: daysAgo(2),
      }),
    );
    assert.equal(fresh.observedUntil?.slice(0, 10), daysAgo(2).slice(0, 10));
    const withData = await addEvidence(
      conn,
      fresh.id,
      parseEvidenceInput({
        kind: 'primary',
        url: 'https://data.example.org/rain',
        publisher: 'Example Met Service',
        locator: 'Station table, 48 h totals',
        publishedAt: daysAgo(1.5),
        updatedAt: daysAgo(0.1),
        dataAsOf: daysAgo(1),
      }),
    );
    assert.equal(withData.timing.timing, 'new_observation');
    assert.ok(withData.timing.scriptPhrase.startsWith('observed '));
    assert.deepEqual(withData.timing.warnings, ['updated_after_publication']);
    assert.ok(withData.evidence[0]!.updatedAt && withData.evidence[0]!.dataAsOf);

    // Old data published this week is never presented as a new observation.
    const old = await createClaim(
      conn,
      parseClaimInput({
        topicKey,
        statement: 'Glacier mass loss was 1.2 m water equivalent.',
        kind: 'measurement',
        value: 1.2,
        unit: 'm w.e.',
        observedAt: daysAgo(800),
        observedUntil: daysAgo(500),
      }),
    );
    const oldWithEvidence = await addEvidence(
      conn,
      old.id,
      parseEvidenceInput({
        kind: 'primary',
        url: 'https://data.example.org/glacier',
        publisher: 'Example Glacier Survey',
        locator: 'Annual balance table',
        publishedAt: daysAgo(3),
        dataAsOf: daysAgo(500),
      }),
    );
    assert.equal(oldWithEvidence.timing.timing, 'archival_series');
    assert.ok(oldWithEvidence.timing.warnings.includes('old_data_newly_published'));
    assert.match(oldWithEvidence.timing.scriptPhrase, /not a new observation/);

    // A measurement without an observation date is flagged, never "current".
    const undated = await createClaim(
      conn,
      parseClaimInput({
        topicKey,
        statement: 'Wind gusts of 180 km/h.',
        kind: 'measurement',
        value: 180,
        unit: 'km/h',
      }),
    );
    assert.equal(undated.timing.timing, 'undated');
    assert.ok(undated.timing.warnings.includes('missing_observation_date'));

    // The period must stay in order, in the service and in the database.
    await assert.rejects(
      updateClaim(conn, fresh.id, { observedUntil: daysAgo(30) }),
      (error) => error instanceof ClaimValidationError && error.fields.includes('observedUntil'),
    );
    await assert.rejects(
      conn.pool.query(
        `UPDATE claims SET observed_until = observed_at - interval '1 day' WHERE id = $1`,
        [fresh.id],
      ),
      /claims_observation_period/,
    );

    const list = await listClaims(conn, { topicKey });
    assert.equal(list.claims.length, 3);
    assert.deepEqual(list.dataStand.lines, [
      `Example Glacier Survey — data as of ${formatted(daysAgo(500))}`,
      `Example Met Service — data as of ${formatted(daysAgo(1))}`,
    ]);
    assert.equal(list.dataStand.asOf!.slice(0, 10), daysAgo(1).slice(0, 10));
  } finally {
    await conn.pool.query('DELETE FROM claims WHERE topic_key = $1', [topicKey]);
    await conn.pool.end();
  }
});

function formatted(value: string) {
  const d = new Date(value);
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
