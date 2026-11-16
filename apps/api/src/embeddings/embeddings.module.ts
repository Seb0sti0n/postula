import { Module } from '@nestjs/common';
import { EmbedPendingService } from './embed-pending.service.js';
import { EMBEDDER, OllamaEmbedder } from './embedder.js';

@Module({
  providers: [
    { provide: EMBEDDER, useFactory: () => new OllamaEmbedder() },
    EmbedPendingService,
  ],
  exports: [EMBEDDER, EmbedPendingService],
})
export class EmbeddingsModule {}
