import type { MatchingService } from '../matching/matching.service.js';
import { K, type EvalConfig } from './metrics.js';

export const RERANK_CONFIG = 'hybrid+rerank';

/** The re-ranked eval config. A degraded result is retrieval order, so it is never scored as the re-ranker. */
export function rerankConfig(matching: MatchingService): EvalConfig {
  return {
    name: RERANK_CONFIG,
    run: async (profile, now) => {
      const { matches, degraded } = await matching.match(profile, {
        now,
        limit: K,
      });
      if (degraded) {
        throw new Error(
          `re-rank degraded for profile ${profile.id}; not scoring the fallback`,
        );
      }
      return matches.map((m) => m.process.id);
    },
  };
}
