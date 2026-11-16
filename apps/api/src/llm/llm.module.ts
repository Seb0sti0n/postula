import { Module } from '@nestjs/common';
import { config } from '../config.js';
import { AiSdkLlm, LLM } from './llm.js';

@Module({
  providers: [
    {
      provide: LLM,
      useFactory: () =>
        config.anthropicApiKey ? new AiSdkLlm(config.anthropicApiKey) : null,
    },
  ],
  exports: [LLM],
})
export class LlmModule {}
