import {
  CANDIDATES,
  type MatchingService,
  type RetrievalMode,
} from '../matching/matching.service.js';
import { K, type EvalConfig } from './metrics.js';

/**
 * A plain retrieval config, ranked the way the product ranks: fuse the 50 candidates, serve the first K.
 * Asking retrieve() for K directly would cut each list before the content_key collapse and the fusion.
 */
export function retrievalConfig(
  matching: MatchingService,
  mode: RetrievalMode,
): EvalConfig {
  return {
    name: mode,
    run: async (profile, now) =>
      (await matching.retrieve(profile, { now, mode, limit: CANDIDATES }))
        .slice(0, K)
        .map((p) => p.id),
  };
}

export const RERANK_CONFIG = 'hybrid+rerank';

export const EXPAND_RERANK_CONFIG = 'hybrid+expand+rerank';

function matchConfig(
  matching: MatchingService,
  name: string,
  expand: boolean,
): EvalConfig {
  return {
    name,
    run: async (profile, now) => {
      const { matches, degraded, expanded } = await matching.match(profile, {
        now,
        limit: K,
        expand,
      });
      if (degraded) {
        throw new Error(
          `re-rank degraded for profile ${profile.id}; not scoring the fallback`,
        );
      }
      if (expand && !expanded) {
        throw new Error(
          `expansion failed for profile ${profile.id}; not scoring it as ${RERANK_CONFIG}`,
        );
      }
      return matches.map((m) => m.process.id);
    },
  };
}

/** The re-ranked eval config. A degraded result is retrieval order, so it is never scored as the re-ranker. */
export function rerankConfig(matching: MatchingService): EvalConfig {
  return matchConfig(matching, RERANK_CONFIG, false);
}

/** Re-ranked with LLM-expanded search terms; a failed expansion would silently score as plain re-rank, so it throws. */
export function expandRerankConfig(matching: MatchingService): EvalConfig {
  return matchConfig(matching, EXPAND_RERANK_CONFIG, true);
}
