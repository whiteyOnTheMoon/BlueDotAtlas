import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { mediaWorkflow } from '@bluedotatlas/core/media-workflow';
import {
  createMediaAsset,
  createProject,
  decideProjectMedia,
  getMediaWorkflow,
  mediaWorkflowFacts,
  migrateDatabase,
  openDatabase,
  recordMediaWorkflowRun,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('134: media workflow facts, recorded attempts and append-only log', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  const tag = randomUUID().slice(0, 8);
  try {
    const { project } = await createProject(conn, { title: 'Media workflow 134 ' + tag });
    let report = await getMediaWorkflow(conn, project.id);
    assert.deepEqual(report.jobs, []);
    assert.equal(report.stages[0]?.state, 'waiting');

    const topicKey = 'c-' + randomUUID();
    await conn.pool.query(
      "UPDATE video_projects SET topic_key = $2, topic_label = 'Storm', topic_selected_at = now() WHERE id = $1::uuid",
      [project.id, topicKey],
    );
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, topicKey, 'a'.repeat(64)],
    );
    report = await getMediaWorkflow(conn, project.id);
    assert.deepEqual(report.jobs, ['initial_search']);
    const fingerprint = report.stages[0]!.fingerprint!;
    assert.equal(fingerprint, topicKey + ':1');

    // A failed attempt is recorded and never due again for the same input.
    await recordMediaWorkflowRun(conn, project.id, {
      job: 'initial_search',
      fingerprint,
      outcome: 'failed',
      detail: 'NoSearchQueries: The topic gives no search terms',
    });
    report = await getMediaWorkflow(conn, project.id);
    assert.deepEqual(report.jobs, []);
    assert.equal(report.stages[0]?.state, 'attempted');
    assert.deepEqual(
      report.runs.map((r) => [r.seq, r.job, r.outcome]),
      [[1, 'initial_search', 'failed']],
    );
    const audit = await conn.pool.query(
      "SELECT count(*)::integer AS n FROM audit_events WHERE project_id = $1::uuid AND event_type = 'project.media_workflow_job'",
      [project.id],
    );
    assert.equal(audit.rows[0].n, 1);

    // A new snapshot is a new input.
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 2, $2, 'accepted_updates', '{}'::jsonb, $3)`,
      [project.id, topicKey, 'b'.repeat(64)],
    );
    assert.deepEqual((await getMediaWorkflow(conn, project.id)).jobs, ['initial_search']);

    // Approved project media change the media fingerprint, not the script.
    const before = await mediaWorkflowFacts(conn, project.id);
    const asset = await createMediaAsset(
      conn,
      {
        provider: 'own_upload',
        providerAssetId: 'wf-' + tag,
        kind: 'image',
        title: 'Workflow ' + tag,
        originUrl: 'https://example.invalid/wf-' + tag,
        creator: 'Synthetic',
        mimeType: 'image/jpeg',
        fileSha256: null,
        sizeBytes: null,
        durationMs: null,
        width: 1920,
        height: 1080,
      },
      null,
    );
    await decideProjectMedia(conn, project.id, {
      assetIds: [asset.id],
      decision: 'approved',
      note: null,
    });
    const after = await mediaWorkflowFacts(conn, project.id);
    assert.equal(after.approvedMedia, 1);
    assert.notEqual(after.mediaFingerprint, before.mediaFingerprint);
    assert.deepEqual(after.script, before.script);
    assert.equal(mediaWorkflow(after).stages.find((s) => s.stage === 'script')?.state, 'manual');

    // The log is append-only and bounded.
    await assert.rejects(
      conn.pool.query(
        "UPDATE media_workflow_runs SET outcome = 'created' WHERE project_id = $1::uuid",
        [project.id],
      ),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM media_workflow_runs WHERE project_id = $1::uuid', [project.id]),
      /append-only/,
    );
    await assert.rejects(
      recordMediaWorkflowRun(conn, project.id, {
        job: 'script' as never,
        fingerprint: 'x',
        outcome: 'created',
      }),
      /Unknown media job/,
    );
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO media_workflow_runs (project_id, seq, job, fingerprint, outcome)
         VALUES ($1::uuid, 99, 'script', 'x', 'created')`,
        [project.id],
      ),
      /media_workflow_runs_bounded/,
    );
  } finally {
    await conn.pool.end();
  }
});
