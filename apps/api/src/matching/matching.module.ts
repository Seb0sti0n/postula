import { Module } from '@nestjs/common';
import { EmbeddingsModule } from '../embeddings/embeddings.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { config } from '../config.js';
import {
  CHAT_QUOTA,
  LlmQuota,
  MATCH_QUOTA,
  MAX_UPLOADS_PER_DAY,
  UPLOAD_QUOTA,
  LISTING_QUOTA,
  MAX_LISTINGS_PER_DAY,
  HISTORY_QUOTA,
  MAX_HISTORY_LOOKUPS_PER_DAY,
} from './llm-quota.js';
import { MatchingController } from './matching.controller.js';
import { MatchCache } from './match-cache.js';
import { MatchingService } from './matching.service.js';

// Tokens live in llm-quota.ts so the service can import them without a cycle.
export { CHAT_QUOTA, HISTORY_QUOTA, LISTING_QUOTA, MATCH_QUOTA, UPLOAD_QUOTA };

@Module({
  imports: [EmbeddingsModule, LlmModule],
  controllers: [MatchingController],
  providers: [
    ProcessesRepository,
    MatchCache,
    {
      provide: MATCH_QUOTA,
      useFactory: () => new LlmQuota(config.llmMatchesPerIpPerDay),
    },
    {
      provide: CHAT_QUOTA,
      useFactory: () => new LlmQuota(config.llmChatMessagesPerIpPerDay),
    },
    {
      provide: UPLOAD_QUOTA,
      useFactory: () => new LlmQuota(MAX_UPLOADS_PER_DAY),
    },
    {
      provide: LISTING_QUOTA,
      useFactory: () => new LlmQuota(MAX_LISTINGS_PER_DAY),
    },
    {
      provide: HISTORY_QUOTA,
      useFactory: () => new LlmQuota(MAX_HISTORY_LOOKUPS_PER_DAY),
    },
    MatchingService,
  ],
  exports: [
    MatchingService,
    MATCH_QUOTA,
    CHAT_QUOTA,
    UPLOAD_QUOTA,
    LISTING_QUOTA,
    HISTORY_QUOTA,
  ],
})
export class MatchingModule {}
