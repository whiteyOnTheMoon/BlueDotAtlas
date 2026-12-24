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
  BACKGROUND_FACTS_PROMPT,
  BACKGROUND_MAX_FACTS,
  BACKGROUND_MAX_OWN_URLS,
  BACKGROUND_MAX_PAGES,
  BACKGROUND_PAGES_PROMPT,
  backgroundCandidates,
  backgroundClaimForFact,
  backgroundPagesPromptInput,
  backgroundPublisher,
  pageTitle,
  suggestedPagesFromModel,
  type BackgroundPage,
} from '@bluedotatlas/core/background-research';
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
const pagesPrompt = definePrompt(BACKGROUND_PAGES_PROMPT);
const backgroundPrompt = definePrompt(BACKGROUND_FACTS_PROMPT);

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

export type PageOutcome = {
  url: string;
  publisher: string;
  status: string;
  paragraphs: number;
  /** Background pages only (DEC-180): own, suggested by the LLM or curated. */
  origin?: BackgroundPage['origin'];
};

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

/** Reads background pages in order until BACKGROUND_MAX_PAGES have readable text. */
async function readBackgroundPages(
  candidates: BackgroundPage[],
): Promise<{ articles: FactArticle[]; pages: PageOutcome[] }> {
  const articles: FactArticle[] = [];
  const pages: PageOutcome[] = [];
  for (const c of candidates) {
    if (articles.length >= BACKGROUND_MAX_PAGES) break;
    const publisher = backgroundPublisher(c.url);
    try {
      const page = await readPage(c.url);
      const paragraphs = articleParagraphs(page.html);
      pages.push({
        url: c.url,
        publisher,
        status: paragraphs.length ? 'read' : 'no_text',
        paragraphs: paragraphs.length,
        origin: c.origin,
      });
      if (paragraphs.length)
        articles.push({
          ref: 'A' + (articles.length + 1),
          url: c.url,
          newsItemId: null,
          title: pageTitle(page.html) ?? publisher,
          publisher,
          publishedAt: null,
          paragraphs,
        });
    } catch (error) {
      pages.push({
        url: c.url,
        publisher,
        status: error instanceof FeedError ? error.code : 'network_error',
        paragraphs: 0,
        origin: c.origin,
      });
    }
  }
  return { articles, pages };
}

/**
 * Roadmap 139 (DEC-180): POST /api/v1/topic-clusters/<id>/facts/background collects
 * background facts from explainer pages: the editor's own pages (`urls`), pages the LLM
 * suggests for this topic (`suggest`, default true; institution sites only) and a curated
 * list per event type. Every page is really read; every fact passes the quote check of 139.
 * Optional body: { projectId, urls, suggest, approvedMaxEur }.
 */
export async function backgroundFactsRoute(request: NextRequest, params: Promise<{ id: string }>) {
  const denied = await adminGate();
  if (denied) return denied;
  const body = await jsonBody(request);
  if ('response' in body) return body.response;
  const json = (body.json ?? {}) as Record<string, unknown>;
  if (typeof json !== 'object' || Array.isArray(json))
    return problem(400, 'invalid_input', 'Expected a JSON object', 'body');
  const extra = Object.keys(json).filter(
    (k) => !['projectId', 'approvedMaxEur', 'urls', 'suggest'].includes(k),
  );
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
  const urls = json.urls ?? [];
  if (
    !Array.isArray(urls) ||
    urls.length > BACKGROUND_MAX_OWN_URLS ||
    urls.some((u) => typeof u !== 'string' || !/^https?:\/\/\S{3,500}$/i.test(u.trim()))
  )
    return problem(
      400,
      'invalid_input',
      `urls must be up to ${BACKGROUND_MAX_OWN_URLS} http(s) addresses`,
      'urls',
    );
  if (json.suggest !== undefined && typeof json.suggest !== 'boolean')
    return problem(400, 'invalid_input', 'suggest must be true or false', 'suggest');
  const suggest = json.suggest !== false;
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
    const budget = {
      store: llmGenerationStore(connection),
      projectId,
      monthlyCapEur: monthlyCapFromEnv(process.env),
      ...(typeof approved === 'number' ? { approvedMaxEur: approved } : {}),
    };
    let costEur = 0;
    // 159: background pages already read for this topic are not read again; a new round
    // asks the LLM for other pages.
    const knownRows = await connection.pool.query<{ url: string }>(
      `SELECT DISTINCT e.url FROM claim_evidence e JOIN claims c ON c.id = e.claim_id
        WHERE c.topic_key = $1 AND e.news_item_id IS NULL LIMIT 200`,
      [topic.key],
    );
    const known = knownRows.rows.map((r) => r.url);
    // 1. Pages the LLM suggests for this topic. A failed suggestion is no reason to stop:
    //    own and curated pages still work.
    let suggested: string[] = [];
    let suggestionFailed: string | null = null;
    if (suggest) {
      try {
        const run = await runGeneration({
          adapter,
          prompt: pagesPrompt,
          input: backgroundPagesPromptInput(topic, known),
          purpose: 'background_pages',
          timeoutMs: 60_000,
          ...budget,
        });
        costEur += run.record.costEur;
        suggested = suggestedPagesFromModel(run.record.output ?? '');
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        if (['approval_required', 'budget_exceeded'].includes(error.code)) return llmFailure(error);
        suggestionFailed = error.code;
      }
    }
    const candidates = backgroundCandidates({
      own: (urls as string[]).map((u) => u.trim()),
      suggested,
      eventType: topic.eventType,
      known,
    });
    const { articles, pages } = await readBackgroundPages(candidates);
    if (!articles.length)
      return problem(
        422,
        'no_page_text',
        candidates.length
          ? 'None of the background pages could be read: ' +
              pages.map((p) => `${p.publisher} (${p.status})`).join(', ')
          : 'No background pages for this topic: add the address of an explainer page.',
      );
    let generationId: string;
    let output: string;
    try {
      const run = await runGeneration({
        adapter,
        prompt: backgroundPrompt,
        input: factPromptInput(topic.label, articles),
        purpose: 'background_facts',
        timeoutMs: 120_000,
        ...budget,
      });
      generationId = run.id;
      output = run.record.output ?? '';
      costEur += run.record.costEur;
    } catch (error) {
      if (error instanceof LlmError) return llmFailure(error);
      throw error;
    }
    const parsed = factsFromModel(output, articles, { maxFacts: BACKGROUND_MAX_FACTS });
    if (!parsed.ok)
      return problem(
        422,
        'model_output_invalid',
        `The model answer is not a valid fact list (generation ${generationId}): ${parsed.error}`,
      );
    const saved = await saveExtractedFacts(
      connection,
      topic.key,
      parsed.facts.map((f) => backgroundClaimForFact(f, topic.key, generationId)),
      {
        projectId,
        generationId,
        rejected: parsed.rejected.length,
        pages: articles.length,
        background: true,
      },
    );
    return result(
      {
        topicKey: topic.key,
        generationId,
        costEur,
        suggested: suggested.length,
        suggestionFailed,
        pages,
        created: saved.created,
        duplicates: saved.duplicates,
        rejected: parsed.rejected,
      },
      201,
    );
  });
}
