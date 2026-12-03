import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { CategoriesController } from './categories/categories.controller.js';
import { DbModule } from './db/db.module.js';
import { EmbeddingsModule } from './embeddings/embeddings.module.js';
import { SyncModule } from './sync/sync.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { LlmModule } from './llm/llm.module.js';
import { ProcessesController } from './processes/processes.controller.js';
import { ProcessesRepository } from './processes/processes.repository.js';
import { MatchingModule } from './matching/matching.module.js';
import { HistoryModule } from './history/history.module.js';
import { ChatModule } from './chat/chat.module.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DbModule,
    SyncModule,
    EmbeddingsModule,
    MatchingModule,
    ChatModule,
    DocumentsModule,
    HistoryModule,
    LlmModule,
  ],
  controllers: [AppController, CategoriesController, ProcessesController],
  providers: [AppService, ProcessesRepository],
})
export class AppModule {}
