import { Logger, Module } from '@nestjs/common';
import { config } from '../config.js';
import { DB, type Db } from '../db/db.module.js';
import { BudgetedLlm } from './budgeted-llm.js';
import { AiSdkLlm, LLM } from './llm.js';
import { PRICES_USD_PER_MTOK } from './prices.js';

@Module({
  providers: [
    {
      provide: LLM,
      inject: [DB],
      useFactory: (db: Db) => {
        const log = new Logger('LlmModule');
        if (!config.anthropicApiKey) {
          log.warn(
            'No ANTHROPIC_API_KEY: free mode, results are not AI-ranked',
          );
          return null;
        }
        // Fail at startup, not on the first paid call.
        if (!Object.hasOwn(PRICES_USD_PER_MTOK, config.rerankModel))
          throw new Error(
            `RERANK_MODEL "${config.rerankModel}" has no price; add it to PRICES_USD_PER_MTOK in src/llm/prices.ts`,
          );
        log.log(
          `AI ranking on: model ${config.rerankModel}, monthly budget $${config.llmMonthlyBudgetUsd}`,
        );
        return new BudgetedLlm(
          new AiSdkLlm(config.anthropicApiKey),
          db,
          config.llmMonthlyBudgetUsd,
        );
      },
    },
  ],
  exports: [LLM],
})
export class LlmModule {}
