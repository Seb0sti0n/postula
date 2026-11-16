import { Module } from '@nestjs/common';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { SecopClient } from '../secop/secop.client.js';
import { SyncService } from './sync.service.js';

@Module({
  providers: [
    { provide: SecopClient, useFactory: () => new SecopClient() },
    ProcessesRepository,
    SyncService,
  ],
  exports: [SyncService],
})
export class SyncModule {}
