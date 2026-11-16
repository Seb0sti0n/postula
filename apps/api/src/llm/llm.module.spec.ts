import { config } from '../config.js';
import { BudgetedLlm } from './budgeted-llm.js';
import { LlmModule } from './llm.module.js';
import { LLM } from './llm.js';

describe('LlmModule', () => {
  it('provides a BudgetedLlm when there is an API key', () => {
    const original = config.anthropicApiKey;
    config.anthropicApiKey = 'sk-ant-fake-key-for-tests';
    try {
      const providers = Reflect.getMetadata('providers', LlmModule) as {
        provide: unknown;
        useFactory: (db: unknown) => unknown;
      }[];
      const llm = providers.find((p) => p.provide === LLM)!.useFactory({});
      expect(llm).toBeInstanceOf(BudgetedLlm);
    } finally {
      config.anthropicApiKey = original;
    }
  });
});
