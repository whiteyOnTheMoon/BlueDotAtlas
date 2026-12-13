import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { parseClaimInput, parseEvidenceInput } from '@bluedotatlas/core/claims';
import {
  addEvidence,
  ClaimNotFound,
  ClaimReferenceError,
  ClaimRuleError,
  createClaim,
  createProject,
  getClaim,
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

test('090: key figures need primary evidence or a visible uncertainty marker', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const topicKey = 'c-' + randomUUID();
  try {
    // Synthetic statements and sources written for this test.
    const pressure = await createClaim(
      conn,
      parseClaimInput({
        topicKey,
        statement: 'The central pressure fell to 902 hPa.',
        kind: 'measurement',
        value: 902,
        unit: 'hPa',
        observedAt: '2026-10-28T06:00:00Z',
      }),
    );
    assert.equal(pressure.keyFigure, true);
    assert.equal(pressure.assessment.marker, 'needs_evidence');
    assert.deepEqual(pressure.assessment.issues, ['key_figure_without_primary']);

    const context = await createClaim(
      conn,
      parseClaimInput({ topicKey, statement: 'The storm formed east of Barbados.', kind: 'event' }),
    );
    let list = await listClaims(conn, { topicKey });
    assert.deepEqual(list.readiness, { keyFigures: 1, ready: false, missing: [pressure.id] });

    // Secondary evidence is not enough to call a key figure supported.
    const withNews = await addEvidence(
      conn,
      pressure.id,
      parseEvidenceInput({
        kind: 'secondary',
        url: 'https://news.example.org/storm-pressure',
        publisher: 'News Site',
        locator: 'paragraph 4',
        excerpt: 'pressure dropped to about 900 hPa',
      }),
    );
    assert.equal(withNews.assessment.marker, 'secondary_only');
    await assert.rejects(
      updateClaim(conn, pressure.id, { status: 'supported' }),
      (e) => e instanceof ClaimRuleError && e.issues.join() === 'key_figure_without_primary',
    );

    // A visible uncertainty marker satisfies the rule — but only with its note.
    await assert.rejects(updateClaim(conn, pressure.id, { status: 'uncertain' }), ClaimRuleError);
    const uncertain = await updateClaim(conn, pressure.id, {
      status: 'uncertain',
      uncertaintyNote: 'Only a news estimate so far; awaiting the advisory.',
      confidence: 'low',
    });
    assert.equal(uncertain.assessment.marker, 'uncertain');
    assert.equal((await listClaims(conn, { topicKey })).readiness.ready, true);

    // Primary evidence with an exact locator → supported.
    const primary = await addEvidence(
      conn,
      pressure.id,
      parseEvidenceInput({
        kind: 'primary',
        url: 'https://www.nhc.noaa.gov/text/synthetic-advisory-12.shtml',
        publisher: 'NOAA National Hurricane Center',
        locator: 'Public Advisory 12, "Summary of 600 AM" block',
        excerpt: 'MINIMUM CENTRAL PRESSURE...902 MB',
        publishedAt: '2026-10-28T10:00:00Z',
      }),
    );
    const supported = await updateClaim(conn, pressure.id, {
      status: 'supported',
      uncertaintyNote: null,
      confidence: 'high',
    });
    assert.equal(supported.assessment.marker, 'primary_backed');
    assert.equal(supported.evidence.length, 2);
    assert.equal(supported.evidence[1]!.locator, 'Public Advisory 12, "Summary of 600 AM" block');

    // Withdrawing the primary evidence never leaves "supported" behind.
    const primaryId = primary.evidence.find((e) => e.kind === 'primary')!.id;
    const withdrawn = await withdrawEvidence(conn, pressure.id, primaryId);
    assert.equal(withdrawn.status, 'unverified');
    assert.ok(withdrawn.evidence.find((e) => e.id === primaryId)!.withdrawnAt);
    assert.equal(withdrawn.assessment.marker, 'secondary_only');
    assert.equal(withdrawn.evidence.length, 2, 'evidence is kept, only withdrawn');

    // Contradictions are visible.
    const contradicted = await addEvidence(
      conn,
      pressure.id,
      parseEvidenceInput({
        kind: 'primary',
        stance: 'contradicts',
        url: 'https://www.nhc.noaa.gov/text/synthetic-report.shtml',
        publisher: 'NOAA National Hurricane Center',
        locator: 'Tropical Cyclone Report, table 1',
      }),
    );
    assert.equal(contradicted.assessment.marker, 'contradicted');
    assert.ok(contradicted.assessment.issues.includes('contradicted'));

    // Database guards behind the service.
    await assert.rejects(
      conn.pool.query(
        "UPDATE claims SET status = 'disputed', uncertainty_note = NULL WHERE id = $1",
        [pressure.id],
      ),
    );
    await assert.rejects(
      createClaim(
        conn,
        parseClaimInput({ topicKey, statement: 'x', kind: 'event', status: 'supported' }),
      ),
      ClaimRuleError,
    );
    await assert.rejects(
      createClaim(
        conn,
        parseClaimInput({ projectId: randomUUID(), statement: 'x', kind: 'event' }),
      ),
      ClaimReferenceError,
    );
    await assert.rejects(
      addEvidence(
        conn,
        context.id,
        parseEvidenceInput({
          kind: 'secondary',
          newsItemId: randomUUID(),
          url: 'https://e.example.org/',
          publisher: 'P',
          locator: 'L',
        }),
      ),
      ClaimReferenceError,
    );
    await assert.rejects(updateClaim(conn, randomUUID(), { status: 'unverified' }), ClaimNotFound);
    await assert.rejects(withdrawEvidence(conn, context.id, primaryId), ClaimNotFound);

    // Project-scoped claims.
    const { project } = await createProject(conn, { title: 'Claims 090 ' + topicKey.slice(2, 10) });
    const projectClaim = await createClaim(
      conn,
      parseClaimInput({
        projectId: project.id,
        statement: 'Rainfall reached 600 mm.',
        kind: 'measurement',
        value: 600,
        unit: 'mm',
      }),
    );
    list = await listClaims(conn, { projectId: project.id });
    assert.deepEqual(
      list.claims.map((c) => c.id),
      [projectClaim.id],
    );
    assert.deepEqual(await getClaim(conn, projectClaim.id), projectClaim);
  } finally {
    await conn.pool.end();
  }
});
