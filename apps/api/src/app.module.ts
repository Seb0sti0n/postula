import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { DbModule } from './db/db.module.js';
import { EmbeddingsModule } from './embeddings/embeddings.module.js';
import { SyncModule } from './sync/sync.module.js';

@Module({
  imports: [ScheduleModule.forRoot(), DbModule, SyncModule, EmbeddingsModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
