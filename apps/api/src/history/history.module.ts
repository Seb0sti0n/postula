import { Module } from '@nestjs/common';
import { MatchingModule } from '../matching/matching.module.js';
import { HistoryRepository } from './history.repository.js';
import { EntityHistoryService } from './history.service.js';
import { SecopContractsClient } from './secop-contracts.client.js';

@Module({
  imports: [MatchingModule],
  providers: [
    {
      provide: SecopContractsClient,
      useFactory: () => new SecopContractsClient(),
    },
    HistoryRepository,
    EntityHistoryService,
  ],
  exports: [EntityHistoryService],
})
export class HistoryModule {}
