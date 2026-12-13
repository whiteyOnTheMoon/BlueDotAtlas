import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createProject,
  findVoicePreview,
  listVoicePreviews,
  llmGenerationStore,
  migrateDatabase,
  monthAiSpendEur,
  openDatabase,
  saveVoicePreview,
  ttsGenerationStore,
  voicePreviewAudio,
  voicePreviewKey,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const wav = () => {
  const out = new Uint8Array(44 + 4800);
  out.set([82, 73, 70, 70], 0);
  return out;
};

test('124: TTS log shares the pot with LLM, is append-only; previews are cached per key', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Voice preview 124 ' + Date.now() });
    const now = new Date();
    const before = await monthAiSpendEur(conn, now);
    const tts = ttsGenerationStore(conn);
    const gen = await tts.record({
      projectId: project.id,
      purpose: 'voice_preview',
      provider: 'fixture',
      model: 'synthetic-tts-1',
      modelVersion: 'synthetic-tts-1',
      voiceId: 'synthetic-a',
      language: 'en',
      speed: 1,
      style: null,
      text: 'Polo grew fast.',
      status: 'succeeded',
      errorCode: null,
      audioSeconds: 1.2,
      estimatedCostEur: 0.002,
      costEur: 0.0015,
      durationMs: 12,
    });
    const after = await monthAiSpendEur(conn, now);
    assert.equal(Math.round((after - before) * 1e6), 1500);
    // The LLM budget check sees TTS spend too (one pot, policy 016).
    assert.equal(await llmGenerationStore(conn).monthSpendEur(now), after);
    assert.equal(await tts.monthSpendEur(now), after);
    await assert.rejects(
      conn.pool.query('UPDATE tts_generations SET cost_eur = 0 WHERE id = $1::uuid', [gen.id]),
      (e: Error & { cause?: { message?: string } }) =>
        /append-only/.test(e.message + (e.cause?.message ?? '')),
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM tts_generations WHERE id = $1::uuid', [gen.id]),
      (e: Error & { cause?: { message?: string } }) =>
        /append-only/.test(e.message + (e.cause?.message ?? '')),
    );
    await assert.rejects(
      tts.record({
        projectId: null,
        purpose: 'voice_preview',
        provider: 'fixture',
        model: 'm',
        modelVersion: null,
        voiceId: 'v',
        language: 'en',
        speed: 1,
        style: null,
        text: 't',
        status: 'failed',
        errorCode: null,
        audioSeconds: 0,
        estimatedCostEur: 0,
        costEur: 0,
        durationMs: 0,
      }),
      (e: Error & { cause?: { constraint?: string } }) =>
        e.cause?.constraint === 'tts_generations_outcome',
    );

    const key = voicePreviewKey('{"v":"x"}');
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.equal(await findVoicePreview(conn, project.id, key), null);
    const input = {
      projectId: project.id,
      cacheKey: key,
      generationId: gen.id,
      scriptVersion: 2,
      presetId: 'documentary_female',
      provider: 'fixture',
      model: 'synthetic-tts-1',
      voiceId: 'synthetic-a',
      language: 'en',
      speed: 1,
      style: null,
      text: 'Polo grew fast.',
      wav: wav(),
      sampleRate: 24000,
      audioSeconds: 1.2,
    };
    const saved = await saveVoicePreview(conn, input);
    assert.equal(saved.voiceId, 'synthetic-a');
    assert.equal(saved.costEur, 0.0015);
    const again = await saveVoicePreview(conn, { ...input, voiceId: 'synthetic-b' });
    assert.equal(again.id, saved.id, 'same key keeps the first preview');
    assert.equal((await findVoicePreview(conn, project.id, key))?.id, saved.id);
    assert.equal((await listVoicePreviews(conn, project.id)).length, 1);
    const audio = await voicePreviewAudio(conn, project.id, saved.id);
    assert.equal(audio?.length, 44 + 4800);
    assert.equal(audio?.subarray(0, 4).toString('ascii'), 'RIFF');
    const other = await createProject(conn, { title: 'Other 124 ' + Date.now() });
    assert.equal(await voicePreviewAudio(conn, other.project.id, saved.id), null);
    await assert.rejects(
      saveVoicePreview(conn, { ...input, cacheKey: 'nothex', audioSeconds: 1 }),
      (e: Error & { cause?: { constraint?: string } }) =>
        e.cause?.constraint === 'voice_previews_bounded',
    );
  } finally {
    await conn.pool.end();
  }
});
