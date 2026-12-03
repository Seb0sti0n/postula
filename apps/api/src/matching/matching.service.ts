import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EMBEDDER, embedText, type Embedder } from '../embeddings/embedder.js';
import { EmbeddingCacheMissError } from '../embeddings/file-cached-embedder.js';
import {
  ProcessesRepository,
  type ProcessRecord,
  type SearchFilters,
  type SearchHit,
} from '../processes/processes.repository.js';
import { config } from '../config.js';
import { bogotaNowFloating } from '../secop/normalize.js';
import { LlmBudgetExhaustedError } from '../llm/budgeted-llm.js';
import { LlmCacheMissError } from '../llm/file-cached-llm.js';
import { LLM, type Llm } from '../llm/llm.js';
import { expandTerms } from './expand.js';
import { fuse } from './fusion.js';
import { LlmQuota, MATCH_QUOTA, quotaKey } from './llm-quota.js';
import { MatchCache, matchCacheKey, type CachedMatch } from './match-cache.js';
import { toView, type DegradedCause, type MatchEvent } from './match-events.js';
import type { CompanyProfile } from './profile.js';
import { rerankStream } from './rerank.js';
import { embeddingQuery, keywordTerms } from './search-terms.js';

/** How many fused candidates the re-ranker sees. */
export const CANDIDATES = 50;

export type RetrievalMode = 'keywords' | 'embeddings' | 'hybrid';

export type Match = { process: ProcessRecord; reason: string | null };
export type MatchResult = {
  matches: Match[];
  degraded: boolean;
  /** Whether the search terms were expanded: null when not requested, false when it failed or there is no LLM; true when expansion ran or needed no call (empty description). */
  expanded: boolean | null;
  /** Why the result is degraded. */
  cause?: DegradedCause;
};

type StreamState = { expanded: boolean | null; candidates: ProcessRecord[] };

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  constructor(
    private readonly repository: ProcessesRepository,
    @Inject(EMBEDDER) private readonly embedder: Embedder,
    @Inject(LLM) private readonly llm: Llm | null,
    // Absent in the eval, which must neither cache nor meter.
    @Inject(MatchCache) @Optional() private readonly cache?: MatchCache,
    @Inject(MATCH_QUOTA) @Optional() private readonly quota?: LlmQuota,
  ) {}

  /**
   * The best `limit` processes for a profile, re-ranked by the LLM with a reason each.
   * Without an LLM, or when it fails, the matches streamed so far, else the first `limit` retrieved with no reasons.
   */
  async match(
    profile: CompanyProfile,
    options: { now?: Date; limit?: number; expand?: boolean } = {},
  ): Promise<MatchResult> {
    const { limit = 15 } = options;
    const state: StreamState = { expanded: null, candidates: [] };
    const reasons = new Map<string, string>();
    let done: MatchEvent | undefined;
    for await (const event of this.run(profile, options, state)) {
      if (event.type === 'match') reasons.set(event.id, event.reason);
      if (event.type === 'done') done = event;
    }
    const byId = new Map(state.candidates.map((p) => [p.id, p]));
    const { expanded } = state;
    if (done?.type === 'done' && done.degraded) {
      const kept = [...reasons].map(([id, reason]) => ({
        process: byId.get(id)!,
        reason,
      }));
      return {
        matches: kept.length
          ? kept
          : state.candidates
              .slice(0, limit)
              .map((process) => ({ process, reason: null })),
        degraded: true,
        cause: done.cause,
        expanded,
      };
    }
    return {
      matches: [...reasons].map(([id, reason]) => ({
        process: byId.get(id)!,
        reason,
      })),
      degraded: false,
      expanded,
    };
  }

  /**
   * Expansion (when on), retrieval, one `candidates` event, then `match` events and one `done`
   * (none when `signal` aborts). A quota unit is taken only when an LLM call is about to happen.
   */
  matchStream(
    profile: CompanyProfile,
    options: {
      now?: Date;
      limit?: number;
      expand?: boolean;
      clientKey?: string;
      signal?: AbortSignal;
    } = {},
  ): AsyncIterable<MatchEvent> {
    return this.run(profile, options, { expanded: null, candidates: [] });
  }

  private async *run(
    profile: CompanyProfile,
    options: {
      now?: Date;
      limit?: number;
      expand?: boolean;
      clientKey?: string;
      signal?: AbortSignal;
    },
    state: StreamState,
  ): AsyncGenerator<MatchEvent> {
    // Off until the eval decides whether expansion ships.
    const { now = new Date(), limit = 15, expand = false, signal } = options;
    const key = matchCacheKey(
      profile,
      bogotaNowFloating(now).slice(0, 10),
      limit,
      expand,
    );
    // Expansion changes the candidates, so its cached matches could only be checked by paying for it again.
    const cache = expand ? undefined : this.cache;
    const cached = this.llm ? await cache?.get(key) : null;
    let cause: DegradedCause | null = this.llm ? null : 'no-llm';
    if (!cached && this.llm && this.quota) {
      if (!this.quota.tryTake(quotaKey(options.clientKey), now))
        cause = 'rate-limit';
    }
    let extraTerms: string[] = [];
    if (expand) state.expanded = false;
    if (expand && this.llm && !cached && !cause) {
      try {
        extraTerms = await expandTerms(this.llm, config.rerankModel, profile);
        state.expanded = true;
      } catch (error) {
        if (error instanceof LlmCacheMissError) throw error;
        if (error instanceof LlmBudgetExhaustedError) cause = 'budget';
        else
          this.logger.error(
            `Term expansion failed; searching without it: ${error instanceof Error ? error.message : String(error)}`,
            error instanceof Error ? error.stack : undefined,
          );
      }
    }
    const candidates = await this.retrieve(profile, {
      now,
      limit: CANDIDATES,
      extraTerms,
    });
    state.candidates = candidates;
    yield { type: 'candidates', processes: candidates.map(toView) };
    if (cause) return yield { type: 'done', degraded: true, cause };
    const byId = new Map(candidates.map((p) => [p.id, p]));
    if (cached) {
      for (const { id, reason } of cached)
        if (byId.has(id)) yield { type: 'match', id, reason };
      return yield { type: 'done', degraded: false };
    }
    // Nothing to rank: skip the paid call.
    if (candidates.length === 0) return yield { type: 'done', degraded: false };
    const kept: CachedMatch[] = [];
    const ranked = rerankStream(
      this.llm!,
      config.rerankModel,
      profile,
      candidates,
      limit,
      signal,
    ).elements[Symbol.asyncIterator]();
    const aborted = new Promise<'aborted'>((resolve) => {
      if (signal?.aborted) resolve('aborted');
      signal?.addEventListener('abort', () => resolve('aborted'), {
        once: true,
      });
    });
    try {
      for (;;) {
        const next = await Promise.race([ranked.next(), aborted]);
        if (next === 'aborted') return;
        if (next.done) break;
        kept.push(next.value);
        yield { type: 'match', ...next.value };
      }
    } catch (error) {
      // An offline eval with a missing recording must fail, not score the fallback.
      if (error instanceof LlmCacheMissError) throw error;
      if (signal?.aborted) return;
      if (error instanceof LlmBudgetExhaustedError)
        return yield { type: 'done', degraded: true, cause: 'budget' };
      this.logger.error(
        `Re-rank failed; keeping ${kept.length} streamed matches: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return yield { type: 'done', degraded: true, cause: 'error' };
    } finally {
      // Consumer stopped early (return() at a yield): close the LLM call too.
      const closing = ranked.return?.()?.catch(() => {});
      // An aborted pull may never settle; do not wait for it.
      if (!signal?.aborted) await closing;
    }
    await cache?.put(key, kept);
    yield { type: 'done', degraded: false };
  }

  /** The best `limit` open processes for a profile, in rank order. */
  async retrieve(
    profile: CompanyProfile,
    options: {
      now?: Date;
      mode?: RetrievalMode;
      limit?: number;
      extraTerms?: string[];
    } = {},
  ): Promise<ProcessRecord[]> {
    const { now = new Date(), mode = 'hybrid', limit = CANDIDATES } = options;
    const filters: SearchFilters = {
      now,
      departments: profile.departments,
      minCop: profile.minCop,
      maxCop: profile.maxCop,
    };
    const lists: SearchHit[][] = [];
    if (mode !== 'embeddings') {
      const terms = keywordTerms(profile, options.extraTerms);
      lists.push(await this.repository.keywordSearch(terms, filters, limit));
    }
    if (mode !== 'keywords') {
      try {
        const [vector] = await this.embedder.embed([
          embedText(embeddingQuery(profile)),
        ]);
        lists.push(
          await this.repository.embeddingSearch(vector, filters, limit),
        );
      } catch (error) {
        // A down embedder should cost recall, not the whole search; evals must still fail loudly.
        if (mode === 'embeddings' || error instanceof EmbeddingCacheMissError)
          throw error;
        this.logger.warn(
          `Searching by keywords only: ${(error as Error).message}`,
        );
      }
    }
    const hits = fuse(lists, limit);
    return this.repository.findByIds([...new Set(hits.map((h) => h.id))]);
  }
}
