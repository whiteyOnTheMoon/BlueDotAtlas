import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createProject,
  FactReviewInvalid,
  listFactReviews,
  migrateDatabase,
  openDatabase,
  recordFactReview,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('118: fact-check review decisions are validated, audited and append-only', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Fact reviews 118 ' + Date.now() });
    const issue = {
      id: '0123456789abcdef',
      severity: 'issue' as const,
      code: 'unsupported_number',
    };
    const warning = {
      id: 'fedcba9876543210',
      severity: 'warning' as const,
      code: 'claim_overused',
    };

    await assert.rejects(
      recordFactReview(conn, project.id, {
        scriptVersion: 1,
        finding: issue,
        decision: 'accepted',
      }),
      FactReviewInvalid,
    );
    await assert.rejects(
      recordFactReview(conn, project.id, {
        scriptVersion: 1,
        finding: issue,
        decision: 'false_positive',
        note: 'no',
      }),
      FactReviewInvalid,
    );
    // The database refuses the same, even past the service.
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO script_fact_reviews (project_id, script_version, finding_id, severity, code, decision, note, reviewer)
         VALUES ($1::uuid, 1, $2, 'issue', 'x', 'accepted', '', 'admin')`,
        [project.id, issue.id],
      ),
    );

    await recordFactReview(conn, project.id, {
      scriptVersion: 1,
      finding: issue,
      decision: 'false_positive',
      note: 'The figure is in the source table.',
    });
    await recordFactReview(conn, project.id, {
      scriptVersion: 1,
      finding: warning,
      decision: 'accepted',
    });
    const reviews = await listFactReviews(conn, project.id);
    assert.deepEqual(
      reviews.map((r) => [r.findingId, r.decision]),
      [
        [issue.id, 'false_positive'],
        [warning.id, 'accepted'],
      ],
    );
    const audit = await conn.pool.query(
      `SELECT count(*)::int AS n FROM audit_events WHERE event_type = 'project.fact_review' AND target_id = $1::uuid`,
      [project.id],
    );
    assert.equal(audit.rows[0].n, 2);
    await assert.rejects(
      conn.pool.query('UPDATE script_fact_reviews SET note = $1 WHERE project_id = $2::uuid', [
        'changed',
        project.id,
      ]),
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM script_fact_reviews WHERE project_id = $1::uuid', [project.id]),
    );
  } finally {
    await conn.pool.end();
  }
});
