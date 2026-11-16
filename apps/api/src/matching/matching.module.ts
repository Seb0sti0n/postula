import { Module } from '@nestjs/common';
import { EmbeddingsModule } from '../embeddings/embeddings.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { LlmQuota } from './llm-quota.js';
import { MatchingController } from './matching.controller.js';
import { MatchCache } from './match-cache.js';
import { MatchingService } from './matching.service.js';

@Module({
  imports: [EmbeddingsModule, LlmModule],
  controllers: [MatchingController],
  providers: [ProcessesRepository, MatchCache, LlmQuota, MatchingService],
  exports: [MatchingService],
})
export class MatchingModule {}
