import { createHash } from 'node:crypto';
import { ttsGenerations, voicePreviews } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 124: TTS call log and the voice preview cache. The log implements the
 * `TtsGenerationStore` contract of `@bluedotatlas/providers/tts` structurally; its monthly
 * sum is the one AI/TTS pot together with `llm_generations` (policy 016).
 */
export type TtsGenerationInput = {
  projectId: string | null;
  purpose: string;
  provider: string;
  model: string;
  modelVersion: string | null;
  voiceId: string;
  language: string;
  speed: number;
  style: string | null;
  text: string;
  status: 'succeeded' | 'failed';
  errorCode: string | null;
  audioSeconds: number;
  estimatedCostEur: number;
  costEur: number;
  durationMs: number;
};

const monthStart = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

/** LLM and TTS spend of the calendar month (UTC), in EUR. */
export async function monthAiSpendEur(conn: ReturnTypeOfOpenDatabase, now: Date) {
  const r = await conn.pool.query<{ total: string | null }>(
    `SELECT (COALESCE((SELECT SUM(cost_eur) FROM llm_generations WHERE created_at >= $1::timestamptz), 0)
           + COALESCE((SELECT SUM(cost_eur) FROM tts_generations WHERE created_at >= $1::timestamptz), 0))::text AS total`,
    [monthStart(now)],
  );
  return Number(r.rows[0]?.total ?? 0);
}

export function ttsGenerationStore(conn: ReturnTypeOfOpenDatabase) {
  return {
    monthSpendEur: (now: Date) => monthAiSpendEur(conn, now),
    async record(entry: TtsGenerationInput) {
      const [row] = await conn.db
        .insert(ttsGenerations)
        .values({
          projectId: entry.projectId,
          purpose: entry.purpose,
          provider: entry.provider,
          model: entry.model,
          modelVersion: entry.modelVersion,
          voiceId: entry.voiceId,
          language: entry.language,
          speed: entry.speed,
          style: entry.style,
          text: entry.text,
          status: entry.status,
          errorCode: entry.errorCode,
          audioSeconds: entry.audioSeconds,
          estimatedCostEur: entry.estimatedCostEur.toFixed(6),
          costEur: entry.costEur.toFixed(6),
          durationMs: Math.round(entry.durationMs),
        })
        .returning({ id: ttsGenerations.id });
      return { id: row!.id };
    },
  };
}

export const voicePreviewKey = (cacheInput: string) =>
  createHash('sha256').update(cacheInput).digest('hex');

export type VoicePreviewDto = {
  id: string;
  purpose: 'script' | 'pronunciation';
  scriptVersion: number | null;
  spokenText: string | null;
  presetId: string;
  provider: string;
  model: string;
  voiceId: string;
  language: string;
  speed: number;
  style: string | null;
  text: string;
  audioSeconds: number;
  costEur: number;
  createdAt: string;
};

type Row = {
  id: string;
  purpose: 'script' | 'pronunciation';
  script_version: number | null;
  spoken_text: string | null;
  preset_id: string;
  provider: string;
  model: string;
  voice_id: string;
  language: string;
  speed: number;
  style: string | null;
  text: string;
  audio_seconds: number;
  cost_eur: string;
  created_at: Date | string;
};

const SELECT = `SELECT p.id, p.purpose, p.script_version, p.spoken_text, p.preset_id, p.provider, p.model, p.voice_id,
  p.language, p.speed, p.style, p.text, p.audio_seconds, g.cost_eur::text AS cost_eur, p.created_at
  FROM voice_previews p JOIN tts_generations g ON g.id = p.generation_id`;

const dto = (r: Row): VoicePreviewDto => ({
  id: r.id,
  purpose: r.purpose,
  scriptVersion: r.script_version,
  spokenText: r.spoken_text,
  presetId: r.preset_id,
  provider: r.provider,
  model: r.model,
  voiceId: r.voice_id,
  language: r.language,
  speed: r.speed,
  style: r.style,
  text: r.text,
  audioSeconds: r.audio_seconds,
  costEur: Number(r.cost_eur),
  createdAt: new Date(r.created_at).toISOString(),
});

export async function findVoicePreview(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  cacheKey: string,
) {
  const r = await conn.pool.query<Row>(
    `${SELECT} WHERE p.project_id = $1::uuid AND p.cache_key = $2`,
    [projectId, cacheKey],
  );
  return r.rows[0] ? dto(r.rows[0]) : null;
}

/** Newest first; previews of every script version (the editor sees which is current). */
export async function listVoicePreviews(conn: ReturnTypeOfOpenDatabase, projectId: string) {
  const r = await conn.pool.query<Row>(
    `${SELECT} WHERE p.project_id = $1::uuid ORDER BY p.created_at DESC, p.id LIMIT 100`,
    [projectId],
  );
  return r.rows.map(dto);
}

export async function saveVoicePreview(
  conn: ReturnTypeOfOpenDatabase,
  input: {
    projectId: string;
    cacheKey: string;
    generationId: string;
    purpose?: 'script' | 'pronunciation';
    scriptVersion: number | null;
    spokenText?: string | null;
    presetId: string;
    provider: string;
    model: string;
    voiceId: string;
    language: string;
    speed: number;
    style: string | null;
    text: string;
    wav: Uint8Array;
    sampleRate: number;
    audioSeconds: number;
  },
) {
  await conn.db
    .insert(voicePreviews)
    .values({
      projectId: input.projectId,
      cacheKey: input.cacheKey,
      generationId: input.generationId,
      purpose: input.purpose ?? 'script',
      scriptVersion: input.scriptVersion,
      spokenText: input.spokenText ?? null,
      presetId: input.presetId,
      provider: input.provider,
      model: input.model,
      voiceId: input.voiceId,
      language: input.language,
      speed: input.speed,
      style: input.style,
      text: input.text,
      audio: Buffer.from(input.wav),
      sampleRate: input.sampleRate,
      audioSeconds: input.audioSeconds,
    })
    .onConflictDoNothing();
  return (await findVoicePreview(conn, input.projectId, input.cacheKey))!;
}

export async function voicePreviewAudio(
  conn: ReturnTypeOfOpenDatabase,
  projectId: string,
  previewId: string,
): Promise<Buffer | null> {
  const r = await conn.pool.query<{ audio: Buffer }>(
    'SELECT audio FROM voice_previews WHERE project_id = $1::uuid AND id = $2::uuid',
    [projectId, previewId],
  );
  return r.rows[0]?.audio ?? null;
}
