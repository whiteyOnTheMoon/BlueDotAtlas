import type { NextRequest } from 'next/server';
import {
  articleParagraphs,
  articlePublisher,
  chooseArticles,
  claimForFact,
  factPromptInput,
  factsFromModel,
  FACT_EXTRACTION_PROMPT,
  type FactArticle,
} from '@bluedotatlas/core/fact-extraction';
import {
  getTopicCluster,
  getTopicClusterByKey,
  llmGenerationStore,
  parseApiUuid,
  saveExtractedFacts,
} from '@bluedotatlas/db/api';
import {
  definePrompt,
  llmAdapterFromEnv,
  LlmError,
  monthlyCapFromEnv,
  runGeneration,
} from '@bluedotatlas/providers/llm';
import { fetchArticle, FeedError } from '@bluedotatlas/providers/rss';
import { adminGate, databaseAction, methodDenied, problem, result } from './api-v1';
import { jsonBody } from './sources-api';

/**
 * Roadmap 139 (DEC-171): POST /api/v1/topic-clusters/<id>/facts/extract reads the pages of
 * the topic's reports, asks the configured LLM for facts with verbatim quotes, checks every
 * quote and number against the page text and stores the passing facts as claims with
 * evidence. Optional body: { projectId, approvedMaxEur }.
 */
const factPrompt = definePrompt(FACT_EXTRACTION_PROMPT);

/**
 * Tests only: with a loopback origin here, every page is read from that local fixture server
 * as `<origin>/<host><path>` (no network). Anything but http://127.0.0.1:<port> is ignored.
 */
function testOrigin(): string | null {
  const raw = process.env.BDA_FACTS_TEST_PAGE_ORIGIN?.trim();
  return raw && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(raw) ? raw : null;
}

function readPage(url: string) {
  const local = testOrigin();
  if (!local) return fetchArticle(url);
  const u = new URL(url);
  return fetchArticle(local + '/' + u.host + u.pathname + u.search, {
    allowPrivateForTests: true,
    fetchImpl: fetch,
  });
}

export type PageOutcome = { url: string; publisher: string; status: string; paragraphs: number };

async function readPages(
  members: {
    newsItemId: string;
    title: string;
    originalUrl: string;
    sourceName: string;
    publishedAt: string | null;
  }[],
): Promise<{ articles: FactArticle[]; pages: PageOutcome[] }> {
  const articles: FactArticle[] = [];
  const pages: PageOutcome[] = [];
  for (const m of chooseArticles(members)) {
    const publisher = articlePublisher(m.originalUrl, m.sourceName);
    try {
      const page = await readPage(m.originalUrl);
      const paragraphs = articleParagraphs(page.html);
      pages.push({
        url: m.originalUrl,
        publisher,
        status: paragraphs.length ? 'read' : 'no_text',
        paragraphs: paragraphs.length,
      });
      if (paragraphs.length)
        articles.push({
          ref: 'A' + (articles.length + 1),
          url: m.originalUrl,
          newsItemId: m.newsItemId,
          title: m.title,
          publisher,
          publishedAt: m.publishedAt,
          paragraphs,
        });
    } catch (error) {
      pages.push({
        url: m.originalUrl,
        publisher,
        status: error instanceof FeedError ? error.code : 'network_error',
        paragraphs: 0,
      });
    }
  }
  return { articles, pages };
}

function llmFailure(error: LlmError) {
  const status = ['disabled', 'not_configured'].includes(error.code)
    ? 409
    : ['approval_required', 'budget_exceeded'].includes(error.code)
      ? 402
      : 502;
  return problem(status, 'llm_' + error.code, error.message);
}

export async function extractFactsRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = (body.json ?? {}) as Record<string, unknown>;
  if (typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter((k) => k !== 'projectId' && k !== 'approvedMaxEur');
  if (extra.length) return problem(400, 'invalid_input', 'Unknown field', extra[0]);
  let projectId: string | null = null;
  if (json.projectId !== undefined && json.projectId !== null) {
    try {
      projectId = parseApiUuid(String(json.projectId));
    } catch {
      return problem(400, 'invalid_input', 'Invalid project identifier', 'projectId');
    }
  }
  const approved = json.approvedMaxEur;
  if (
    approved !== undefined &&
    !(typeof approved === 'number' && Number.isFinite(approved) && approved > 0 && approved <= 25)
  )
    return problem(400, 'invalid_input', 'approvedMaxEur must be 0–25', 'approvedMaxEur');
  // The cluster id, or its stable key `c-<uuid>` as projects store it (094).
  const raw = (await params).id;
  let id: string;
  try {
    id = parseApiUuid(raw.startsWith('c-') ? raw.slice(2) : raw);
  } catch {
    return problem(400, 'invalid_input', 'Invalid resource identifier', 'id');
  }
  const byKey = raw.startsWith('c-');
  return databaseAction(async (connection) => {
    const topic = byKey
      ? await getTopicClusterByKey(connection, 'c-' + id)
      : await getTopicCluster(connection, id);
    if (!topic) return problem(404, 'not_found', 'Resource not found');
    if (projectId) {
      const p = await connection.pool.query(
        'SELECT 1 FROM video_projects WHERE id = $1::uuid AND deleted_at IS NULL',
        [projectId],
      );
      if (!p.rowCount) return problem(404, 'not_found', 'Resource not found');
    }
    let adapter;
    try {
      adapter = llmAdapterFromEnv(process.env);
    } catch (error) {
      if (error instanceof LlmError) return llmFailure(error);
      throw error;
    }
    const { articles, pages } = await readPages(topic.members);
    if (!articles.length)
      return problem(
        422,
        'no_page_text',
        'None of the report pages could be read: ' +
          pages.map((p) => `${p.publisher} (${p.status})`).join(', '),
      );
    let generationId: string;
    let output: string;
    let costEur: number;
    try {
      const run = await runGeneration({
        adapter,
        prompt: factPrompt,
        input: factPromptInput(topic.label, articles),
        store: llmGenerationStore(connection),
        purpose: 'fact_extraction',
        projectId,
        monthlyCapEur: monthlyCapFromEnv(process.env),
        ...(typeof approved === 'number' ? { approvedMaxEur: approved } : {}),
        timeoutMs: 120_000,
      });
      generationId = run.id;
      output = run.record.output ?? '';
      costEur = run.record.costEur;
    } catch (error) {
      if (error instanceof LlmError) return llmFailure(error);
      throw error;
    }
    const parsed = factsFromModel(output, articles);
    if (!parsed.ok)
      return problem(
        422,
        'model_output_invalid',
        `The model answer is not a valid fact list (generation ${generationId}): ${parsed.error}`,
      );
    const saved = await saveExtractedFacts(
      connection,
      topic.key,
      parsed.facts.map((f) => claimForFact(f, topic.key, generationId)),
      { projectId, generationId, rejected: parsed.rejected.length, pages: articles.length },
    );
    return result(
      {
        topicKey: topic.key,
        generationId,
        costEur,
        pages,
        created: saved.created,
        duplicates: saved.duplicates,
        rejected: parsed.rejected,
      },
      201,
    );
  });
}

export function rejectExtractFactsMethod(request: NextRequest) {
  return methodDenied(request, 'POST');
}
