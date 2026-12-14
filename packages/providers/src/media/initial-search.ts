import {
  INITIAL_SEARCH_PER_QUERY,
  rankInitialCandidates,
  type InitialSearchPlan,
  type RankedSuggestion,
} from '@bluedotatlas/core/media-initial-search';
import type { ProviderOutcome } from './registry.js';
import type { MediaRegistry } from './registry.js';
import type { MediaCandidate } from './types.js';

export type InitialSearchOutcome = { queryId: string; providers: ProviderOutcome[] };

export type InitialSearchResult = {
  outcomes: InitialSearchOutcome[];
  suggestions: RankedSuggestion<MediaCandidate>[];
};

/**
 * Roadmap 107: runs the planned queries against every enabled provider (two at a time, so a
 * provider is not flooded) and ranks the merged hits. A failing provider or query is reported
 * in `outcomes` and never stops the others.
 */
export async function runInitialSearch(
  registry: MediaRegistry,
  plan: InitialSearchPlan,
  perQuery = INITIAL_SEARCH_PER_QUERY,
): Promise<InitialSearchResult> {
  const outcomes: InitialSearchOutcome[] = [];
  const hits: { queryId: string; candidate: MediaCandidate }[] = [];
  const queue = [...plan.queries];
  const worker = async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      try {
        const found = await registry.searchAll({ text: q.text, kinds: q.kinds, perPage: perQuery });
        outcomes.push({ queryId: q.id, providers: found.providers });
        for (const candidate of found.candidates) hits.push({ queryId: q.id, candidate });
      } catch {
        outcomes.push({ queryId: q.id, providers: [] });
      }
    }
  };
  await Promise.all([worker(), worker()]);
  outcomes.sort((a, b) => a.queryId.localeCompare(b.queryId, 'en', { numeric: true }));
  return { outcomes, suggestions: rankInitialCandidates(plan, hits) };
}
