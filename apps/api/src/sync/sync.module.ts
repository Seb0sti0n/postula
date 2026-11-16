import { Module } from '@nestjs/common';
import { EmbeddingsModule } from '../embeddings/embeddings.module.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { SecopClient } from '../secop/secop.client.js';
import { SyncJob } from './sync.cron.js';
import { SyncService } from './sync.service.js';

@Module({
  imports: [EmbeddingsModule],
  providers: [
    { provide: SecopClient, useFactory: () => new SecopClient() },
    ProcessesRepository,
    SyncService,
    SyncJob,
  ],
  exports: [SyncService, SyncJob],
})
export class SyncModule {}
