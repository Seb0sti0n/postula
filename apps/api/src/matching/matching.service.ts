import { Inject, Injectable, Logger } from '@nestjs/common';
import { EMBEDDER, embedText, type Embedder } from '../embeddings/embedder.js';
import {
  ProcessesRepository,
  type ProcessRecord,
  type SearchFilters,
  type SearchHit,
} from '../processes/processes.repository.js';
import { config } from '../config.js';
import { LlmCacheMissError } from '../llm/file-cached-llm.js';
import { LLM, type Llm } from '../llm/llm.js';
import { expandTerms } from './expand.js';
import { fuse } from './fusion.js';
import type { CompanyProfile } from './profile.js';
import { rerank } from './rerank.js';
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
};

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  constructor(
    private readonly repository: ProcessesRepository,
    @Inject(EMBEDDER) private readonly embedder: Embedder,
    @Inject(LLM) private readonly llm: Llm | null,
  ) {}

  /**
   * The best `limit` processes for a profile, re-ranked by the LLM with a reason each.
   * Without an LLM, or when it fails, the first `limit` retrieved with no reasons.
   */
  async match(
    profile: CompanyProfile,
    options: { now?: Date; limit?: number; expand?: boolean } = {},
  ): Promise<MatchResult> {
    // Off until the eval decides whether expansion ships.
    const { now = new Date(), limit = 15, expand = false } = options;
    let extraTerms: string[] = [];
    let expanded: boolean | null = expand ? false : null;
    if (expand && this.llm) {
      try {
        extraTerms = await expandTerms(this.llm, config.rerankModel, profile);
        expanded = true;
      } catch (error) {
        if (error instanceof LlmCacheMissError) throw error;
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
    const degraded = (): MatchResult => ({
      matches: candidates
        .slice(0, limit)
        .map((process) => ({ process, reason: null })),
      degraded: true,
      expanded,
    });
    if (!this.llm) return degraded();
    // Nothing to rank: skip the paid call.
    if (candidates.length === 0)
      return { matches: [], degraded: false, expanded };
    try {
      const ranked = await rerank(
        this.llm,
        config.rerankModel,
        profile,
        candidates,
        limit,
      );
      const byId = new Map(candidates.map((p) => [p.id, p]));
      return {
        matches: ranked.map(({ id, reason }) => ({
          process: byId.get(id)!,
          reason,
        })),
        degraded: false,
        expanded,
      };
    } catch (error) {
      // An offline eval with a missing recording must fail, not score the fallback.
      if (error instanceof LlmCacheMissError) throw error;
      this.logger.error(
        `Re-rank failed; using retrieval order: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return degraded();
    }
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
      const [vector] = await this.embedder.embed([
        embedText(embeddingQuery(profile)),
      ]);
      lists.push(await this.repository.embeddingSearch(vector, filters, limit));
    }
    const hits = fuse(lists, limit);
    return this.repository.findByIds([...new Set(hits.map((h) => h.id))]);
  }
}
