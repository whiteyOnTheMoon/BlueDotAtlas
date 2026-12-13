import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  createProject,
  getLlmGeneration,
  listLlmGenerations,
  llmGenerationStore,
  migrateDatabase,
  openDatabase,
  saveScriptVersion,
  ScriptGenerationMissing,
} from '../src/index.js';
// Built by test:integration before this runs; relative so db keeps no dependency on providers.
// @ts-expect-error -- plain ESM build output without a declaration path mapping
import * as llm from '../../providers/dist/llm/index.js';

if (process.env.BDA_DB_TEST !== '1') throw new Error('Refusing non-isolated database');
const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/bda_test') {
  throw new Error('Only local bda_test is allowed');
}

test('113: every generation is stored with prompt, model, input, usage and cost; budget uses the month', async () => {
  const conn = openDatabase();
  await migrateDatabase(conn);
  try {
    const { project } = await createProject(conn, { title: 'LLM 113 ' + Date.now() });
    const store = llmGenerationStore(conn);
    const before = await store.monthSpendEur(new Date());
    const prompt = llm.definePrompt({
      id: 'test.integration',
      version: '1.2',
      system: 'Synthetic system prompt.',
      user: 'Facts: {{facts}}',
      maxOutputTokens: 1000,
      thinkingBudget: 0,
    });
    const adapter = llm.fixtureAdapter(() => 'Synthetic outline.', {
      model: 'fixture-priced',
      pricing: { inputUsdPerM: 1, outputUsdPerM: 10 },
    });
    const { id, record } = await llm.runGeneration({
      adapter,
      prompt,
      input: { facts: ['claim-a', 'claim-b'] },
      store,
      purpose: 'outline',
      projectId: project.id,
    });
    assert.equal(record.status, 'succeeded');
    const stored = await getLlmGeneration(conn, id);
    assert.ok(stored);
    assert.equal(stored.promptId, 'test.integration');
    assert.equal(stored.promptVersion, '1.2');
    assert.equal(stored.promptHash, prompt.hash);
    assert.equal(stored.model, 'fixture-priced');
    assert.deepEqual(stored.input, { facts: ['claim-a', 'claim-b'] });
    assert.equal(stored.output, 'Synthetic outline.');
    assert.ok(stored.costEur > 0);
    assert.ok(
      Math.abs((await store.monthSpendEur(new Date())) - before - stored.costEur) < 1e-6,
      'the month sum includes the new cost',
    );

    // A generated script version must name a successful generation of the same project.
    const snapHash = 'e'.repeat(64);
    await conn.pool.query(
      `INSERT INTO topic_snapshots (project_id, version, topic_key, reason, content, content_hash)
       VALUES ($1::uuid, 1, $2, 'selected', '{}'::jsonb, $3)`,
      [project.id, 'c-' + randomUUID(), snapHash],
    );
    const example = JSON.parse(
      readFileSync(
        new URL('../../../docs/editorial/script.v1.example.json', import.meta.url),
        'utf8',
      ),
    );
    const document = {
      ...example,
      projectId: project.id,
      basedOn: { snapshotVersion: 1, snapshotHash: snapHash },
    };
    await assert.rejects(
      saveScriptVersion(conn, project.id, { document, parentVersion: null, origin: 'generated' }),
      ScriptGenerationMissing,
    );
    await assert.rejects(
      saveScriptVersion(conn, project.id, {
        document,
        parentVersion: null,
        origin: 'generated',
        generationId: randomUUID(),
      }),
      ScriptGenerationMissing,
    );
    const generated = await saveScriptVersion(conn, project.id, {
      document,
      parentVersion: null,
      origin: 'generated',
      generationId: id,
    });
    assert.equal(generated.version.generationId, id);
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO script_versions (project_id, version, origin, snapshot_version, content, content_hash, created_by)
         VALUES ($1::uuid, 9, 'generated', 1, '{}'::jsonb, $2, 'admin')`,
        [project.id, 'f'.repeat(64)],
      ),
      /script_versions_generated_traceable/,
    );

    // A month that is almost used up blocks the next priced call, and the refusal is recorded.
    await store.record({
      ...record,
      projectId: null,
      purpose: 'synthetic-spend',
      costEur: Math.max(0, 24.999 - (await store.monthSpendEur(new Date()))),
    });
    await assert.rejects(
      llm.runGeneration({
        adapter,
        prompt,
        input: { facts: [] },
        store,
        purpose: 'outline',
        projectId: project.id,
      }),
      (e: { code?: string }) => e.code === 'budget_exceeded',
    );
    const listed = await listLlmGenerations(conn, { projectId: project.id });
    assert.deepEqual(
      listed.items.map((g) => [g.status, g.errorCode]),
      [
        ['failed', 'budget_exceeded'],
        ['succeeded', null],
      ],
    );
    assert.ok(listed.monthSpendEur >= 24.99);

    await assert.rejects(
      conn.pool.query("UPDATE llm_generations SET output = 'x' WHERE id = $1::uuid", [id]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query('DELETE FROM llm_generations WHERE id = $1::uuid', [id]),
      /append-only/,
    );
    await assert.rejects(
      conn.pool.query(
        `INSERT INTO llm_generations (purpose, prompt_id, prompt_version, prompt_hash, input_hash, input, provider, model, temperature, status, error_code, output, estimated_cost_eur, cost_eur, duration_ms)
         VALUES ('p', 'x', '1', $1, $1, '{}'::jsonb, 'f', 'm', 0, 'succeeded', 'oops', 'out', 0, 0, 0)`,
        ['a'.repeat(64)],
      ),
      /llm_generations_outcome/,
    );
  } finally {
    await conn.pool.end();
  }
});
