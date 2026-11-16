import { Inject, Injectable } from '@nestjs/common';
import { EMBEDDER, embedText, type Embedder } from '../embeddings/embedder.js';
import {
  ProcessesRepository,
  type ProcessRecord,
  type SearchFilters,
  type SearchHit,
} from '../processes/processes.repository.js';
import { fuse } from './fusion.js';
import type { CompanyProfile } from './profile.js';
import { embeddingQuery, keywordTerms } from './search-terms.js';

export type RetrievalMode = 'keywords' | 'embeddings' | 'hybrid';

@Injectable()
export class MatchingService {
  constructor(
    private readonly repository: ProcessesRepository,
    @Inject(EMBEDDER) private readonly embedder: Embedder,
  ) {}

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
    const { now = new Date(), mode = 'hybrid', limit = 50 } = options;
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
