import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createNarrationTake,
  createProject,
  latestAudioQaReport,
  migrateDatabase,
  openDatabase,
  recordAudioQaReport,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('127: audio QA reports are kept per take, newest wins, append-only', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Audio QA 127 ' + Date.now() });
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
          cacheKey: 'f'.repeat(64),
        },
      ],
    });
    assert.equal(await latestAudioQaReport(conn, project.id, take.id), null);
    await recordAudioQaReport(conn, {
      projectId: project.id,
      takeId: take.id,
      version: 'audio-qa-127-v1',
      report: { summary: { issues: 1 } },
      issues: 1,
      warnings: 0,
    });
    await new Promise((r) => setTimeout(r, 5));
    const second = await recordAudioQaReport(conn, {
      projectId: project.id,
      takeId: take.id,
      version: 'audio-qa-127-v1',
      report: { summary: { issues: 0 } },
      issues: 0,
      warnings: 2,
    });
    const latest = await latestAudioQaReport(conn, project.id, take.id);
    assert.equal(latest?.id, second.id);
    assert.equal(latest?.warnings, 2);
    const other = await createProject(conn, { title: 'Audio QA 127 other ' + Date.now() });
    assert.equal(await latestAudioQaReport(conn, other.project.id, take.id), null);
    await assert.rejects(
      conn.pool.query('UPDATE audio_qa_reports SET issues = 0 WHERE take_id = $1::uuid', [take.id]),
      /append-only/,
    );
  } finally {
    await conn.pool.end();
  }
});
