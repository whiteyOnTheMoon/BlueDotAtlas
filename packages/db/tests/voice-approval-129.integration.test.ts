import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  approvedNarration,
  createNarrationTake,
  createProject,
  listVoiceApprovals,
  migrateDatabase,
  openDatabase,
  recordVoiceApproval,
  VoiceApprovalConflict,
  voiceApprovalState,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('129: voice approvals are versioned, append-only and only a current one reaches render', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Voice approval 129 ' + Date.now() });
    const take = await createNarrationTake(conn, {
      projectId: project.id,
      scriptVersion: 1,
      contentHash: 'e'.repeat(64),
      pronunciationVersion: null,
      estimatedCostEur: 0,
      settings: {
        presetId: 'documentary_female',
        provider: 'fixture',
        model: 'synthetic-tts-1',
        voiceId: 'synthetic-a',
        language: 'en',
        speed: 1,
        style: null,
      },
      segments: [
        {
          sectionId: 's',
          segmentId: 'g',
          position: 0,
          text: 'x',
          spokenText: 'x',
          cacheKey: 'd'.repeat(64),
        },
      ],
    });
    const none = await voiceApprovalState(conn, project.id);
    assert.equal(none.status, 'none');
    assert.equal((await approvedNarration(conn, project.id)).narration, null);
    const base = {
      projectId: project.id,
      takeId: take.id,
      scriptVersion: 1,
      timingVersion: 'narration-timing-128-v1',
      timingHash: 'a'.repeat(64),
      durationSeconds: 4.2,
      timeline: { sections: [{ sectionId: 's', start: 0.12, end: 3.85 }], durationSeconds: 4.2 },
      timelineUpdate: { first: true, recheckSections: [] },
      note: null,
    };
    const v1 = await recordVoiceApproval(conn, {
      ...base,
      expectedVersion: 0,
      decision: 'approved',
    });
    assert.equal(v1.version, 1);
    await assert.rejects(
      recordVoiceApproval(conn, { ...base, expectedVersion: 0, decision: 'approved' }),
      VoiceApprovalConflict,
    );
    // Without an approved script the approval is not current: render gets nothing.
    const stale = await voiceApprovalState(conn, project.id);
    assert.equal(stale.status, 'stale');
    assert.equal(stale.approval?.takeId, take.id);
    assert.ok(stale.reasons.some((r) => /not approved/.test(r)));
    const forRender = await approvedNarration(conn, project.id);
    assert.equal(forRender.narration, null);
    assert.ok(forRender.reasons.length > 0);
    const v2 = await recordVoiceApproval(conn, {
      ...base,
      expectedVersion: 1,
      decision: 'revoked',
      timelineUpdate: null,
      note: 'wrong voice',
    });
    assert.equal(v2.version, 2);
    const revoked = await voiceApprovalState(conn, project.id);
    assert.equal(revoked.status, 'none');
    assert.equal(revoked.approval, null);
    assert.match(revoked.reasons[0]!, /revoked/);
    assert.deepEqual(
      (await listVoiceApprovals(conn, project.id)).map((a) => [a.version, a.decision]),
      [
        [2, 'revoked'],
        [1, 'approved'],
      ],
    );
    const audit = await conn.pool.query(
      `SELECT count(*)::int AS n FROM audit_events WHERE project_id = $1::uuid AND event_type = 'project.voice_approval'`,
      [project.id],
    );
    assert.equal(audit.rows[0].n, 2);
    await assert.rejects(
      conn.pool.query(`UPDATE voice_approvals SET note = 'x' WHERE project_id = $1::uuid`, [
        project.id,
      ]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO voice_approvals (project_id, version, take_id, decision, script_version, timing_version, timing_hash, duration_seconds, timeline)
         VALUES ($1::uuid, 3, $2::uuid, 'maybe', 1, 'v', $3, 1, '{}'::jsonb)`,
        [project.id, take.id, 'a'.repeat(64)],
      ),
      (e: { constraint?: string; cause?: { constraint?: string } }) =>
        (e.constraint ?? e.cause?.constraint) === 'voice_approvals_bounded',
    );
  } finally {
    await conn.pool.end();
  }
});
