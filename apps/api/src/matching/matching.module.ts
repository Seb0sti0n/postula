import { Module } from '@nestjs/common';
import { EmbeddingsModule } from '../embeddings/embeddings.module.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { MatchingService } from './matching.service.js';

@Module({
  imports: [EmbeddingsModule],
  providers: [ProcessesRepository, MatchingService],
  exports: [MatchingService],
})
export class MatchingModule {}
