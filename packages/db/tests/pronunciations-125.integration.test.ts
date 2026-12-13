import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createProject,
  getPronunciations,
  migrateDatabase,
  openDatabase,
  PronunciationVersionConflict,
  savePronunciations,
  saveVoicePreview,
  ttsGenerationStore,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('125: pronunciation overrides are versioned per video and append-only', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Pronunciation 125 ' + Date.now() });
    assert.equal(await getPronunciations(conn, project.id), null);
    const v1 = await savePronunciations(conn, project.id, {
      parentVersion: null,
      entries: [{ term: 'Otis', say: 'Oh-tis', kind: 'term' }],
      note: 'storm name',
    });
    assert.equal(v1.version, 1);
    await assert.rejects(
      savePronunciations(conn, project.id, { parentVersion: null, entries: [] }),
      PronunciationVersionConflict,
    );
    const v2 = await savePronunciations(conn, project.id, { parentVersion: 1, entries: [] });
    assert.equal(v2.version, 2);
    assert.deepEqual((await getPronunciations(conn, project.id))?.entries, []);
    const other = await createProject(conn, { title: 'Pronunciation 125 other ' + Date.now() });
    assert.equal(await getPronunciations(conn, other.project.id), null, 'per video');
    await assert.rejects(
      conn.pool.query('DELETE FROM project_pronunciations WHERE project_id = $1::uuid', [
        project.id,
      ]),
      /append-only/,
    );
    const audit = await conn.pool.query(
      `SELECT count(*)::int AS n FROM audit_events WHERE target_id = $1::uuid AND event_type = 'project.pronunciations'`,
      [project.id],
    );
    assert.equal(audit.rows[0].n, 2);

    // A pronunciation test probe has no script version; a script probe must have one.
    const gen = await ttsGenerationStore(conn).record({
      projectId: project.id,
      purpose: 'pronunciation_test',
      provider: 'fixture',
      model: 'synthetic-tts-1',
      modelVersion: null,
      voiceId: 'synthetic-a',
      language: 'en',
      speed: 1,
      style: null,
      text: 'Oh-tis',
      status: 'succeeded',
      errorCode: null,
      audioSeconds: 0.5,
      estimatedCostEur: 0,
      costEur: 0,
      durationMs: 1,
    });
    const base = {
      projectId: project.id,
      generationId: gen.id,
      presetId: 'documentary_female',
      provider: 'fixture',
      model: 'synthetic-tts-1',
      voiceId: 'synthetic-a',
      language: 'en',
      speed: 1,
      style: null,
      text: 'Otis',
      wav: new Uint8Array(100),
      sampleRate: 24000,
      audioSeconds: 0.5,
    };
    const probe = await saveVoicePreview(conn, {
      ...base,
      cacheKey: 'a'.repeat(64),
      purpose: 'pronunciation',
      scriptVersion: null,
      spokenText: 'Oh-tis',
    });
    assert.equal(probe.purpose, 'pronunciation');
    assert.equal(probe.spokenText, 'Oh-tis');
    await assert.rejects(
      saveVoicePreview(conn, { ...base, cacheKey: 'b'.repeat(64), scriptVersion: null }),
      (e: Error & { cause?: { constraint?: string } }) =>
        e.cause?.constraint === 'voice_previews_bounded',
    );
  } finally {
    await conn.pool.end();
  }
});
