import { llmGenerations } from './schema.js';
import type { ReturnTypeOfOpenDatabase } from './types.js';

/**
 * Roadmap 113: storage for LLM generations. Implements the `GenerationStore` contract of
 * `@bluedotatlas/providers/llm` structurally (db does not depend on providers). Records are
 * append-only; the monthly sum of costs feeds the budget check.
 */
export type LlmGenerationInput = {
  projectId: string | null;
  purpose: string;
  promptId: string;
  promptVersion: string;
  promptHash: string;
  inputHash: string;
  input: unknown;
  provider: string;
  model: string;
  modelVersion: string | null;
  temperature: number;
  status: 'succeeded' | 'failed';
  errorCode: string | null;
  output: string | null;
  usage: { inputTokens: number; outputTokens: number; thinkingTokens: number };
  estimatedCostEur: number;
  costEur: number;
  durationMs: number;
};

export type LlmGenerationDto = Omit<LlmGenerationInput, 'input' | 'output'> & {
  id: string;
  createdAt: string;
  hasOutput: boolean;
};

const monthStart = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

export function llmGenerationStore(conn: ReturnTypeOfOpenDatabase) {
  return {
    async monthSpendEur(now: Date) {
      const r = await conn.pool.query<{ total: string | null }>(
        'SELECT COALESCE(SUM(cost_eur), 0)::text AS total FROM llm_generations WHERE created_at >= $1::timestamptz',
        [monthStart(now)],
      );
      return Number(r.rows[0]?.total ?? 0);
    },
    async record(entry: LlmGenerationInput) {
      const [row] = await conn.db
        .insert(llmGenerations)
        .values({
          projectId: entry.projectId,
          purpose: entry.purpose,
          promptId: entry.promptId,
          promptVersion: entry.promptVersion,
          promptHash: entry.promptHash,
          inputHash: entry.inputHash,
          input: entry.input ?? null,
          provider: entry.provider,
          model: entry.model,
          modelVersion: entry.modelVersion,
          temperature: entry.temperature,
          status: entry.status,
          errorCode: entry.errorCode,
          output: entry.output,
          inputTokens: Math.round(entry.usage.inputTokens),
          outputTokens: Math.round(entry.usage.outputTokens),
          thinkingTokens: Math.round(entry.usage.thinkingTokens),
          estimatedCostEur: entry.estimatedCostEur.toFixed(6),
          costEur: entry.costEur.toFixed(6),
          durationMs: Math.round(entry.durationMs),
        })
        .returning({ id: llmGenerations.id });
      return { id: row!.id };
    },
  };
}

type Row = {
  id: string;
  project_id: string | null;
  purpose: string;
  prompt_id: string;
  prompt_version: string;
  prompt_hash: string;
  input_hash: string;
  provider: string;
  model: string;
  model_version: string | null;
  temperature: number;
  status: 'succeeded' | 'failed';
  error_code: string | null;
  has_output: boolean;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  estimated_cost_eur: string;
  cost_eur: string;
  duration_ms: number;
  created_at: Date | string;
};

const COLUMNS = `id, project_id, purpose, prompt_id, prompt_version, prompt_hash, input_hash, provider,
  model, model_version, temperature, status, error_code, output IS NOT NULL AS has_output,
  input_tokens, output_tokens, thinking_tokens, estimated_cost_eur::text, cost_eur::text,
  duration_ms, created_at`;

const toDto = (r: Row): LlmGenerationDto => ({
  id: r.id,
  projectId: r.project_id,
  purpose: r.purpose,
  promptId: r.prompt_id,
  promptVersion: r.prompt_version,
  promptHash: r.prompt_hash,
  inputHash: r.input_hash,
  provider: r.provider,
  model: r.model,
  modelVersion: r.model_version,
  temperature: r.temperature,
  status: r.status,
  errorCode: r.error_code,
  hasOutput: r.has_output,
  usage: {
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    thinkingTokens: r.thinking_tokens,
  },
  estimatedCostEur: Number(r.estimated_cost_eur),
  costEur: Number(r.cost_eur),
  durationMs: r.duration_ms,
  createdAt: new Date(r.created_at).toISOString(),
});

/** Recent generations (without input and output) and this month's spend. */
export async function listLlmGenerations(
  conn: ReturnTypeOfOpenDatabase,
  query: { projectId?: string; limit?: number } = {},
) {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const rows = await conn.pool.query<Row>(
    `SELECT ${COLUMNS} FROM llm_generations
     WHERE ($1::uuid IS NULL OR project_id = $1::uuid)
     ORDER BY created_at DESC, id LIMIT $2`,
    [query.projectId ?? null, limit],
  );
  const monthSpendEur = await llmGenerationStore(conn).monthSpendEur(new Date());
  return { items: rows.rows.map(toDto), monthSpendEur };
}

/** One generation with its input and output (to trace a script back to prompt and data). */
export async function getLlmGeneration(conn: ReturnTypeOfOpenDatabase, id: string) {
  const r = await conn.pool.query<Row & { input: unknown; output: string | null }>(
    `SELECT ${COLUMNS}, input, output FROM llm_generations WHERE id = $1::uuid`,
    [id],
  );
  const row = r.rows[0];
  return row ? { ...toDto(row), input: row.input, output: row.output } : null;
}
