import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  completeNarrationSegment,
  createNarrationTake,
  createProject,
  failNarrationTake,
  finishNarrationTake,
  getNarrationTake,
  migrateDatabase,
  narrationAudioBytes,
  NarrationTakeRunning,
  nextNarrationSegments,
  openDatabase,
  resumeNarrationTake,
  ttsGenerationStore,
} from '../src/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

const settings = {
  presetId: 'documentary_female',
  provider: 'fixture',
  model: 'synthetic-tts-1',
  voiceId: 'synthetic-a',
  language: 'en',
  speed: 1,
  style: null,
};
const key = (c: string) => c.repeat(64);
const segs = (keys: string[]) =>
  keys.map((k, i) => ({
    sectionId: 's-' + i,
    segmentId: 'g-' + i,
    position: i,
    text: 'Segment ' + i,
    spokenText: 'Segment ' + i,
    cacheKey: k,
  }));

test('126: a second take reuses unchanged segment audio and speaks only the changed one', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'Narration 126 ' + Date.now() });
    const base = {
      projectId: project.id,
      contentHash: 'd'.repeat(64),
      pronunciationVersion: null,
      settings,
      estimatedCostEur: 0.01,
    };
    const store = ttsGenerationStore(conn);
    const speakAll = async (takeId: string) => {
      for (const s of await nextNarrationSegments(conn, takeId, 10)) {
        const gen = await store.record({
          projectId: project.id,
          purpose: 'narration',
          provider: 'fixture',
          model: 'synthetic-tts-1',
          modelVersion: null,
          voiceId: 'synthetic-a',
          language: 'en',
          speed: 1,
          style: null,
          text: s.spokenText,
          status: 'succeeded',
          errorCode: null,
          audioSeconds: 1,
          estimatedCostEur: 0.001,
          costEur: 0.001,
          durationMs: 1,
        });
        await completeNarrationSegment(conn, {
          takeId,
          segmentRowId: s.id,
          projectId: project.id,
          audio: {
            cacheKey: s.cacheKey,
            generationId: gen.id,
            settings,
            spokenText: s.spokenText,
            wav: new Uint8Array(100),
            sampleRate: 24000,
            audioSeconds: 1,
            costEur: 0.001,
          },
        });
      }
      await finishNarrationTake(conn, takeId);
      return (await getNarrationTake(conn, project.id, takeId))!;
    };

    const t1 = await createNarrationTake(conn, {
      ...base,
      scriptVersion: 3,
      segments: segs([key('a'), key('b'), key('c')]),
    });
    assert.equal(t1.status, 'running');
    await assert.rejects(
      createNarrationTake(conn, { ...base, scriptVersion: 3, segments: segs([key('a')]) }),
      NarrationTakeRunning,
    );
    const done1 = await speakAll(t1.id);
    assert.equal(done1.status, 'succeeded');
    assert.equal(done1.generatedSegments, 3);
    assert.equal(done1.costEur, 0.003);

    // Acceptance: scene 1 changed (key b → e); scenes 0 and 2 are reused.
    const t2 = await createNarrationTake(conn, {
      ...base,
      scriptVersion: 4,
      segments: segs([key('a'), key('e'), key('c')]),
    });
    assert.equal(t2.reusedSegments, 2);
    assert.deepEqual(
      t2.segments.map((s) => s.status),
      ['reused', 'pending', 'reused'],
    );
    assert.equal(t2.segments[0]!.audioId, done1.segments[0]!.audioId);
    const done2 = await speakAll(t2.id);
    assert.equal(done2.generatedSegments, 1);
    assert.equal(done2.costEur, 0.001);

    // A take whose audio all exists is finished at once.
    const t3 = await createNarrationTake(conn, {
      ...base,
      scriptVersion: 4,
      segments: segs([key('a'), key('e'), key('c')]),
    });
    assert.equal(t3.status, 'succeeded');
    assert.equal(t3.reusedSegments, 3);

    // Failure and resume.
    const t4 = await createNarrationTake(conn, {
      ...base,
      scriptVersion: 5,
      segments: segs([key('f')]),
    });
    const [pending] = await nextNarrationSegments(conn, t4.id, 1);
    await failNarrationTake(conn, {
      takeId: t4.id,
      segmentRowId: pending!.id,
      errorCode: 'rate_limited',
    });
    let failed = (await getNarrationTake(conn, project.id, t4.id))!;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.failedSegments, 1);
    assert.equal(failed.segments[0]!.errorCode, 'rate_limited');
    assert.equal(await resumeNarrationTake(conn, t4.id), true);
    failed = await speakAll(t4.id);
    assert.equal(failed.status, 'succeeded');

    const audio = await narrationAudioBytes(conn, project.id, done1.segments[0]!.audioId!);
    assert.equal(audio?.length, 100);
    const other = await createProject(conn, { title: 'Narration 126 other ' + Date.now() });
    assert.equal(
      await narrationAudioBytes(conn, other.project.id, done1.segments[0]!.audioId!),
      null,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM narration_audio WHERE project_id = $1::uuid', [project.id]),
      /append-only/,
    );
  } finally {
    await conn.pool.end();
  }
});
