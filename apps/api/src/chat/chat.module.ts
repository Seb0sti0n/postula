import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module.js';
import { LlmModule } from '../llm/llm.module.js';
import { MatchingModule } from '../matching/matching.module.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';

@Module({
  imports: [DocumentsModule, LlmModule, MatchingModule],
  controllers: [ChatController],
  providers: [ProcessesRepository, ChatService],
})
export class ChatModule {}
