// Roadmap 113: LLM adapter, prompt versioning, budget and records. No network: Gemini is
// simulated by a local server; all data is synthetic.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import {
  definePrompt,
  fixtureAdapter,
  geminiAdapter,
  llmAdapterFromEnv,
  LlmError,
  monthlyCapFromEnv,
  renderPrompt,
  runGeneration,
} from '../dist/llm/index.js';

const prompt = definePrompt({ id: 'test.outline', version: '1.0', system: 'You write outlines.', user: 'Topic: {{topic}}\nFacts: {{facts}}' });
const memoryStore = (spent = 0) => {
  const records = [];
  return { records, monthSpendEur: async () => spent, record: async (r) => { records.push(r); return { id: 'g' + records.length }; } };
};
const PRICING = { inputUsdPerM: 0.3, outputUsdPerM: 2.5 };

test('113: prompt hash covers the text; input hash is stable and order-independent', () => {
  const same = definePrompt({ id: 'test.outline', version: '1.0', system: 'You write outlines.', user: 'Topic: {{topic}}\nFacts: {{facts}}' });
  const edited = definePrompt({ id: 'test.outline', version: '1.0', system: 'You write outlines!', user: 'Topic: {{topic}}\nFacts: {{facts}}' });
  assert.equal(prompt.hash, same.hash);
  assert.notEqual(prompt.hash, edited.hash, 'a silent edit changes the hash');
  const a = renderPrompt(prompt, { topic: 'Storm', facts: [{ b: 1, a: 2 }] });
  const b = renderPrompt(prompt, { facts: [{ a: 2, b: 1 }], topic: 'Storm' });
  assert.equal(a.inputHash, b.inputHash);
  assert.match(a.user, /Topic: Storm/);
  assert.throws(() => renderPrompt(prompt, { topic: 'x' }), /missing prompt input: facts/);
  assert.throws(() => definePrompt({ id: 'Bad Id', version: '1', system: '', user: '' }));
});

test('113: a generation stores prompt, model, input, usage and output', async () => {
  const store = memoryStore();
  const adapter = fixtureAdapter((r) => 'OUTLINE for ' + r.user.length);
  const { id, record } = await runGeneration({ adapter, prompt, input: { topic: 'Storm', facts: [] }, store, purpose: 'outline', projectId: null });
  assert.equal(id, 'g1');
  assert.equal(record.status, 'succeeded');
  assert.equal(record.promptId, 'test.outline');
  assert.equal(record.promptVersion, '1.0');
  assert.equal(record.promptHash, prompt.hash);
  assert.equal(record.model, 'fixture-v1');
  assert.match(record.output, /^OUTLINE/);
  assert.equal(record.costEur, 0);
  assert.deepEqual(record.input, { topic: 'Storm', facts: [] });
});

test('113: budget policy — approval from 1 EUR, monthly pot never exceeded, both recorded', async () => {
  const big = definePrompt({ id: 'test.big', version: '1', system: 's', user: '{{x}}', maxOutputTokens: 400_000, thinkingBudget: 0 });
  const priced = fixtureAdapter(() => 'ok', { pricing: PRICING });
  const store = memoryStore();
  await assert.rejects(runGeneration({ adapter: priced, prompt: big, input: { x: 'y' }, store, purpose: 'p' }), (e) => e instanceof LlmError && e.code === 'approval_required');
  assert.equal(store.records[0].errorCode, 'approval_required');
  const ok = await runGeneration({ adapter: priced, prompt: big, input: { x: 'y' }, store, purpose: 'p', approvedMaxEur: 2 });
  assert.equal(ok.record.status, 'succeeded');

  const full = memoryStore(24.99);
  await assert.rejects(runGeneration({ adapter: priced, prompt, input: { topic: 't', facts: [] }, store: full, purpose: 'p' }), (e) => e.code === 'budget_exceeded');
  assert.equal(full.records[0].status, 'failed');
  // The cap from the environment can only lower the pot.
  assert.equal(monthlyCapFromEnv({ BDA_LLM_MONTHLY_CAP_EUR: '100' }), 25);
  assert.equal(monthlyCapFromEnv({ BDA_LLM_MONTHLY_CAP_EUR: '5' }), 5);
});

test('113: transient failures are retried, permanent ones are not; timeouts are typed', async () => {
  let calls = 0;
  const flaky = { provider: 'f', model: 'm', pricing: null, async generate() { calls++; if (calls === 1) throw new LlmError('rate_limited'); return { text: 'second', modelVersion: 'm', usage: { inputTokens: 1, outputTokens: 1, thinkingTokens: 0 }, finishReason: 'STOP' }; } };
  const r = await runGeneration({ adapter: flaky, prompt, input: { topic: 't', facts: [] }, store: memoryStore(), purpose: 'p', sleep: async () => {} });
  assert.equal(r.record.output, 'second');
  assert.equal(calls, 2);

  let denied = 0;
  const refused = { ...flaky, async generate() { denied++; throw new LlmError('unauthorized'); } };
  const store = memoryStore();
  await assert.rejects(runGeneration({ adapter: refused, prompt, input: { topic: 't', facts: [] }, store, purpose: 'p', retries: 3, sleep: async () => {} }), (e) => e.code === 'unauthorized');
  assert.equal(denied, 1);
  assert.equal(store.records[0].errorCode, 'unauthorized');

  const slow = { ...flaky, generate: (_r, signal) => new Promise((_, reject) => { const keep = setInterval(() => {}, 5); signal.addEventListener('abort', () => { clearInterval(keep); reject(new Error('aborted')); }); }) };
  await assert.rejects(runGeneration({ adapter: slow, prompt, input: { topic: 't', facts: [] }, store: memoryStore(), purpose: 'p', timeoutMs: 30, retries: 0 }), (e) => e.code === 'timeout');
});

async function fakeGemini(handler) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ url: req.url, key: req.headers['x-goog-api-key'], body: JSON.parse(body) });
      const [status, json] = handler(seen.length);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { seen, base: `http://127.0.0.1:${server.address().port}/v1beta`, close: () => server.close() };
}

test('113: Gemini adapter sends the documented request and reads usage, model version and text', async () => {
  const g = await fakeGemini(() => [200, { candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: '{"ok":true}' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 50 }, modelVersion: 'gemini-2.5-flash-SYNTH' }]);
  try {
    const adapter = geminiAdapter({ apiKey: 'SYNTHETIC-key', model: 'gemini-2.5-flash', pricing: PRICING, baseUrl: g.base });
    const json = definePrompt({ id: 'test.json', version: '2', system: 'sys', user: '{{q}}', json: true });
    const store = memoryStore();
    const { record } = await runGeneration({ adapter, prompt: json, input: { q: 'question' }, store, purpose: 'p' });
    assert.equal(g.seen[0].url, '/v1beta/models/gemini-2.5-flash:generateContent');
    assert.equal(g.seen[0].key, 'SYNTHETIC-key');
    assert.equal(g.seen[0].body.generationConfig.responseMimeType, 'application/json');
    assert.equal(g.seen[0].body.systemInstruction.parts[0].text, 'sys');
    assert.equal(record.output, '{"ok":true}');
    assert.equal(record.modelVersion, 'gemini-2.5-flash-SYNTH');
    assert.deepEqual(record.usage, { inputTokens: 120, outputTokens: 30, thinkingTokens: 50 });
    assert.equal(record.costEur, (120 * 0.3 + 80 * 2.5) / 1e6);
    assert.ok(!JSON.stringify(record).includes('SYNTHETIC-key'), 'the key is never stored');
  } finally {
    g.close();
  }
});

test('113: Gemini errors map to fixed codes without leaking the key', async () => {
  const cases = [[400, 'invalid_request'], [403, 'unauthorized'], [429, 'rate_limited'], [503, 'upstream_error']];
  for (const [status, code] of cases) {
    const g = await fakeGemini(() => [status, { error: { message: 'SYNTHETIC-key echoed' } }]);
    try {
      const adapter = geminiAdapter({ apiKey: 'SYNTHETIC-key', model: 'gemini-2.5-flash', pricing: PRICING, baseUrl: g.base });
      await assert.rejects(adapter.generate({ system: 's', user: 'u', temperature: 0, maxOutputTokens: 10, thinkingBudget: 0, json: false }, AbortSignal.timeout(5000)), (e) => e.code === code && !e.message.includes('SYNTHETIC'));
    } finally {
      g.close();
    }
  }
  for (const [answer, code] of [[{ promptFeedback: { blockReason: 'SAFETY' } }, 'blocked_content'], [{ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'half' }] } }] }, 'truncated'], [{ candidates: [] }, 'unexpected_response']]) {
    const g = await fakeGemini(() => [200, answer]);
    try {
      const adapter = geminiAdapter({ apiKey: 'k', model: 'gemini-2.5-flash', pricing: PRICING, baseUrl: g.base });
      await assert.rejects(adapter.generate({ system: 's', user: 'u', temperature: 0, maxOutputTokens: 10, thinkingBudget: 0, json: false }, AbortSignal.timeout(5000)), (e) => e.code === code);
    } finally {
      g.close();
    }
  }
});

test('113: configuration — off by default, key and checked prices required, fixed endpoint', () => {
  assert.throws(() => llmAdapterFromEnv({}), (e) => e.code === 'disabled');
  assert.throws(() => llmAdapterFromEnv({ BDA_LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' }), (e) => e.code === 'not_configured');
  assert.throws(() => llmAdapterFromEnv({ BDA_LLM_PROVIDER: 'other' }), (e) => e.code === 'not_configured');
  const a = llmAdapterFromEnv({ BDA_LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', BDA_LLM_PRICE_INPUT_USD_PER_M: '0.30', BDA_LLM_PRICE_OUTPUT_USD_PER_M: '2.50' });
  assert.equal(a.model, 'gemini-2.5-flash');
  assert.deepEqual(a.pricing, PRICING);
  assert.equal(llmAdapterFromEnv({ BDA_LLM_PROVIDER: 'gemini', BDA_LLM_MODEL: 'gemini-2.5-pro', GEMINI_API_KEY: 'k', BDA_LLM_PRICE_INPUT_USD_PER_M: '1', BDA_LLM_PRICE_OUTPUT_USD_PER_M: '1' }).model, 'gemini-2.5-pro');
  assert.throws(() => geminiAdapter({ apiKey: 'k', model: 'gemini-2.5-flash', pricing: PRICING, baseUrl: 'https://evil.example/v1beta' }), (e) => e.code === 'not_configured');
});

test('114: a test endpoint from the environment must be local', () => {
  const env = { BDA_LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', BDA_LLM_PRICE_INPUT_USD_PER_M: '1', BDA_LLM_PRICE_OUTPUT_USD_PER_M: '1' };
  assert.equal(llmAdapterFromEnv({ ...env, BDA_LLM_API_BASE: 'http://127.0.0.1:4000/v1beta' }).provider, 'gemini');
  assert.throws(() => llmAdapterFromEnv({ ...env, BDA_LLM_API_BASE: 'https://evil.example/v1beta' }), (e) => e.code === 'not_configured');
});

