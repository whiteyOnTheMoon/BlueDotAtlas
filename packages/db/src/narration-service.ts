import { narrationTakes, narrationTakeSegments } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 126: NarrationAudio and AudioJobs (takes). A take lists every segment of one
 * approved script version; segments whose audio already exists under the same cache key are
 * reused at once, the others are spoken step by step. Costs land in `tts_generations`.
 */
export class NarrationTakeRunning extends Error {
  constructor(readonly takeId: string) {
    super('Another narration take is still running');
    this.name = 'NarrationTakeRunning';
  }
}

export type NarrationTakeSettings = {
  presetId: string;
  provider: string;
  model: string;
  voiceId: string;
  language: string;
  speed: number;
  style: string | null;
};

export type NarrationSegmentDto = {
  id: string;
  sectionId: string;
  segmentId: string;
  position: number;
  text: string;
  spokenText: string;
  cacheKey: string;
  status: 'pending' | 'reused' | 'generated' | 'failed';
  audioId: string | null;
  audioSeconds: number | null;
  errorCode: string | null;
};

export type NarrationTakeDto = NarrationTakeSettings & {
  id: string;
  scriptVersion: number;
  contentHash: string;
  pronunciationVersion: number | null;
  status: 'running' | 'succeeded' | 'failed';
  totalSegments: number;
  reusedSegments: number;
  generatedSegments: number;
  failedSegments: number;
  estimatedCostEur: number;
  costEur: number;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
};

type TakeRow = Record<string, unknown> & {
  id: string;
  created_at: Date;
  finished_at: Date | null;
};

const takeDto = (r: TakeRow): NarrationTakeDto => ({
  id: r.id,
  scriptVersion: r.script_version as number,
  contentHash: r.content_hash as string,
  presetId: r.preset_id as string,
  provider: r.provider as string,
  model: r.model as string,
  voiceId: r.voice_id as string,
  language: r.language as string,
  speed: r.speed as number,
  style: (r.style as string | null) ?? null,
  pronunciationVersion: (r.pronunciation_version as number | null) ?? null,
  status: r.status as NarrationTakeDto['status'],
  totalSegments: r.total_segments as number,
  reusedSegments: r.reused_segments as number,
  generatedSegments: r.generated_segments as number,
  failedSegments: r.failed_segments as number,
  estimatedCostEur: Number(r.estimated_cost_eur),
  costEur: Number(r.cost_eur),
  errorCode: (r.error_code as string | null) ?? null,
  createdAt: new Date(r.created_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
});

/** Cache keys of the project that already have audio. */
export async function existingNarrationKeys(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  keys: string[],
) {
  if (!keys.length) return new Set<string>();
  const r = await conn.pool.query<{ cache_key: string }>(
    'SELECT cache_key FROM narration_audio WHERE project_id = $1::uuid AND cache_key = ANY($2::text[])',
    [projectId, keys],
  );
  return new Set(r.rows.map((x) => x.cache_key));
}

export async function runningNarrationTake(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const r = await conn.pool.query<TakeRow>(
    `SELECT * FROM narration_takes WHERE project_id = $1::uuid AND status = 'running' LIMIT 1`,
    [projectId],
  );
  return r.rows[0] ? takeDto(r.rows[0]) : null;
}

/** Creates the take; segments with existing audio are marked reused immediately. */
export async function createNarrationTake(
  conn: ReturnTypeOfOpenDatabase,
  input: {
    projectId: string;
    scriptVersion: number;
    contentHash: string;
    pronunciationVersion: number | null;
    settings: NarrationTakeSettings;
    estimatedCostEur: number;
    segments: {
      sectionId: string;
      segmentId: string;
      position: number;
      text: string;
      spokenText: string;
      cacheKey: string;
    }[];
  },
) {
  const running = await runningNarrationTake(conn, input.projectId);
  if (running) throw new NarrationTakeRunning(running.id);
  const audio = new Map<string, string>();
  if (input.segments.length) {
    const r = await conn.pool.query<{ id: string; cache_key: string }>(
      'SELECT id, cache_key FROM narration_audio WHERE project_id = $1::uuid AND cache_key = ANY($2::text[])',
      [input.projectId, input.segments.map((s) => s.cacheKey)],
    );
    for (const row of r.rows) audio.set(row.cache_key, row.id);
  }
  const reused = input.segments.filter((s) => audio.has(s.cacheKey)).length;
  const done = reused === input.segments.length;
  let takeId = '';
  try {
    await conn.db.transaction(async (tx) => {
      const [take] = await tx
        .insert(narrationTakes)
        .values({
          projectId: input.projectId,
          scriptVersion: input.scriptVersion,
          contentHash: input.contentHash,
          pronunciationVersion: input.pronunciationVersion,
          ...input.settings,
          status: done ? 'succeeded' : 'running',
          totalSegments: input.segments.length,
          reusedSegments: reused,
          estimatedCostEur: input.estimatedCostEur.toFixed(6),
          ...(done ? { finishedAt: new Date() } : {}),
        })
        .returning({ id: narrationTakes.id });
      takeId = take!.id;
      await tx.insert(narrationTakeSegments).values(
        input.segments.map((s) => ({
          takeId,
          sectionId: s.sectionId,
          segmentId: s.segmentId,
          position: s.position,
          text: s.text,
          spokenText: s.spokenText,
          cacheKey: s.cacheKey,
          status: audio.has(s.cacheKey) ? 'reused' : 'pending',
          audioId: audio.get(s.cacheKey) ?? null,
        })),
      );
    });
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
      const now = await runningNarrationTake(conn, input.projectId);
      throw new NarrationTakeRunning(now?.id ?? '');
    }
    throw error;
  }
  return (await getNarrationTake(conn, input.projectId, takeId))!;
}

export async function getNarrationTake(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  takeId: string,
): Promise<(NarrationTakeDto & { segments: NarrationSegmentDto[] }) | null> {
  const t = await conn.pool.query<TakeRow>(
    'SELECT * FROM narration_takes WHERE project_id = $1::uuid AND id = $2::uuid',
    [projectId, takeId],
  );
  if (!t.rows[0]) return null;
  const s = await conn.pool.query<{
    id: string;
    section_id: string;
    segment_id: string;
    position: number;
    text: string;
    spoken_text: string;
    cache_key: string;
    status: NarrationSegmentDto['status'];
    audio_id: string | null;
    audio_seconds: number | null;
    error_code: string | null;
  }>(
    `SELECT s.id, s.section_id, s.segment_id, s.position, s.text, s.spoken_text, s.cache_key,
            s.status, s.audio_id, a.audio_seconds, s.error_code
     FROM narration_take_segments s LEFT JOIN narration_audio a ON a.id = s.audio_id
     WHERE s.take_id = $1::uuid ORDER BY s.position`,
    [takeId],
  );
  return {
    ...takeDto(t.rows[0]),
    segments: s.rows.map((r) => ({
      id: r.id,
      sectionId: r.section_id,
      segmentId: r.segment_id,
      position: r.position,
      text: r.text,
      spokenText: r.spoken_text,
      cacheKey: r.cache_key,
      status: r.status,
      audioId: r.audio_id,
      audioSeconds: r.audio_seconds,
      errorCode: r.error_code,
    })),
  };
}

export async function listNarrationTakes(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const r = await conn.pool.query<TakeRow>(
    'SELECT * FROM narration_takes WHERE project_id = $1::uuid ORDER BY created_at DESC, id LIMIT 20',
    [projectId],
  );
  return r.rows.map(takeDto);
}

/** Pending segments in narration order (a failed take retried puts its failures back). */
export async function nextNarrationSegments(
  conn: ReturnTypeOfOpenDatabase,
  takeId: string,
  limit: number,
) {
  const r = await conn.pool.query<{ id: string; spoken_text: string; cache_key: string }>(
    `SELECT id, spoken_text, cache_key FROM narration_take_segments
     WHERE take_id = $1::uuid AND status = 'pending' ORDER BY position LIMIT $2`,
    [takeId, limit],
  );
  return r.rows.map((x) => ({ id: x.id, spokenText: x.spoken_text, cacheKey: x.cache_key }));
}

/** Audio that appeared meanwhile (another take) is reused instead of spoken again. */
export async function narrationAudioId(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  cacheKey: string,
) {
  const r = await conn.pool.query<{ id: string }>(
    'SELECT id FROM narration_audio WHERE project_id = $1::uuid AND cache_key = $2',
    [projectId, cacheKey],
  );
  return r.rows[0]?.id ?? null;
}

export async function completeNarrationSegment(
  conn: ReturnTypeOfOpenDatabase,
  input: {
    takeId: string;
    segmentRowId: string;
    projectId: string;
    reusedAudioId?: string;
    audio?: {
      cacheKey: string;
      generationId: string;
      settings: NarrationTakeSettings;
      spokenText: string;
      wav: Uint8Array;
      sampleRate: number;
      audioSeconds: number;
      costEur: number;
    };
  },
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    let audioId = input.reusedAudioId ?? null;
    if (!audioId && input.audio) {
      const a = input.audio;
      await client.query(
        `INSERT INTO narration_audio (project_id, cache_key, generation_id, provider, model, voice_id,
           language, speed, style, spoken_text, audio, sample_rate, audio_seconds)
         VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (project_id, cache_key) DO NOTHING`,
        [
          input.projectId,
          a.cacheKey,
          a.generationId,
          a.settings.provider,
          a.settings.model,
          a.settings.voiceId,
          a.settings.language,
          a.settings.speed,
          a.settings.style,
          a.spokenText,
          Buffer.from(a.wav),
          a.sampleRate,
          a.audioSeconds,
        ],
      );
      const r = await client.query<{ id: string }>(
        'SELECT id FROM narration_audio WHERE project_id = $1::uuid AND cache_key = $2',
        [input.projectId, a.cacheKey],
      );
      audioId = r.rows[0]!.id;
    }
    if (!audioId) throw new Error('narration segment needs audio');
    const reused = !!input.reusedAudioId;
    const updated = await client.query(
      `UPDATE narration_take_segments SET status = $2, audio_id = $3::uuid, error_code = NULL,
         updated_at = now() WHERE id = $1::uuid AND status = 'pending'`,
      [input.segmentRowId, reused ? 'reused' : 'generated', audioId],
    );
    if (updated.rowCount)
      await client.query(
        `UPDATE narration_takes SET
           reused_segments = reused_segments + $2::int,
           generated_segments = generated_segments + $3::int,
           cost_eur = cost_eur + $4::numeric
         WHERE id = $1::uuid`,
        [input.takeId, reused ? 1 : 0, reused ? 0 : 1, (input.audio?.costEur ?? 0).toFixed(6)],
      );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** A segment the provider could not speak; the take stops and can be resumed later. */
export async function failNarrationTake(
  conn: ReturnTypeOfOpenDatabase,
  input: { takeId: string; segmentRowId: string | null; errorCode: string; costEur?: number },
) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    if (input.segmentRowId)
      await client.query(
        `UPDATE narration_take_segments SET status = 'failed', error_code = $2, updated_at = now()
         WHERE id = $1::uuid AND status = 'pending'`,
        [input.segmentRowId, input.errorCode],
      );
    await client.query(
      `UPDATE narration_takes SET status = 'failed', error_code = $2, finished_at = now(),
         failed_segments = (SELECT count(*) FROM narration_take_segments WHERE take_id = $1::uuid AND status = 'failed'),
         cost_eur = cost_eur + $3::numeric
       WHERE id = $1::uuid AND status = 'running'`,
      [input.takeId, input.errorCode, (input.costEur ?? 0).toFixed(6)],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Puts failed segments of a failed take back to pending and runs it again. */
export async function resumeNarrationTake(conn: ReturnTypeOfOpenDatabase, takeId: string) {
  const client = await conn.pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(
      `UPDATE narration_takes SET status = 'running', error_code = NULL, finished_at = NULL,
         failed_segments = 0 WHERE id = $1::uuid AND status = 'failed'`,
      [takeId],
    );
    if (r.rowCount)
      await client.query(
        `UPDATE narration_take_segments SET status = 'pending', error_code = NULL, updated_at = now()
         WHERE take_id = $1::uuid AND status = 'failed'`,
        [takeId],
      );
    await client.query('COMMIT');
    return (r.rowCount ?? 0) > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') return false;
    throw error;
  } finally {
    client.release();
  }
}

/** Marks the take finished once no segment is pending. */
export async function finishNarrationTake(conn: ReturnTypeOfOpenDatabase, takeId: string) {
  await conn.pool.query(
    `UPDATE narration_takes SET status = 'succeeded', finished_at = now()
     WHERE id = $1::uuid AND status = 'running'
       AND NOT EXISTS (SELECT 1 FROM narration_take_segments WHERE take_id = $1::uuid AND status <> 'reused' AND status <> 'generated')`,
    [takeId],
  );
}

export async function narrationAudioBytes(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  audioId: string,
): Promise<Buffer | null> {
  const r = await conn.pool.query<{ audio: Buffer }>(
    'SELECT audio FROM narration_audio WHERE project_id = $1::uuid AND id = $2::uuid',
    [projectId, audioId],
  );
  return r.rows[0]?.audio ?? null;
}

/** Audio of every finished segment of a take, in narration order (for QA and render). */
export async function narrationTakeAudio(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  takeId: string,
) {
  const r = await conn.pool.query<{
    section_id: string;
    segment_id: string;
    text: string;
    audio_id: string;
    audio: Buffer;
  }>(
    `SELECT s.section_id, s.segment_id, s.text, s.audio_id, a.audio
     FROM narration_take_segments s
     JOIN narration_takes t ON t.id = s.take_id
     JOIN narration_audio a ON a.id = s.audio_id
     WHERE t.project_id = $1::uuid AND s.take_id = $2::uuid ORDER BY s.position`,
    [projectId, takeId],
  );
  return r.rows.map((x) => ({
    sectionId: x.section_id,
    segmentId: x.segment_id,
    text: x.text,
    audioId: x.audio_id,
    wav: new Uint8Array(x.audio),
  }));
}

export async function recordAudioQaReport(
  conn: ReturnTypeOfOpenDatabase,
  input: {
    projectId: string;
    takeId: string;
    version: string;
    report: Record<string, unknown>;
    issues: number;
    warnings: number;
  },
) {
  const r = await conn.pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO audio_qa_reports (project_id, take_id, version, report, issues, warnings)
     VALUES ($1::uuid, $2::uuid, $3, $4::jsonb, $5, $6) RETURNING id, created_at`,
    [
      input.projectId,
      input.takeId,
      input.version,
      JSON.stringify(input.report),
      input.issues,
      input.warnings,
    ],
  );
  return { id: r.rows[0]!.id, createdAt: new Date(r.rows[0]!.created_at).toISOString() };
}

export async function latestAudioQaReport(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  takeId: string,
) {
  const r = await conn.pool.query<{
    id: string;
    report: Record<string, unknown>;
    issues: number;
    warnings: number;
    created_at: Date;
  }>(
    `SELECT id, report, issues, warnings, created_at FROM audio_qa_reports
     WHERE project_id = $1::uuid AND take_id = $2::uuid ORDER BY created_at DESC, id LIMIT 1`,
    [projectId, takeId],
  );
  const row = r.rows[0];
  return row
    ? {
        id: row.id,
        report: row.report,
        issues: row.issues,
        warnings: row.warnings,
        createdAt: new Date(row.created_at).toISOString(),
      }
    : null;
}
