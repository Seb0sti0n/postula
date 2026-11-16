import { createAnthropic } from '@ai-sdk/anthropic';
import { generateText, Output } from 'ai';
import type { z } from 'zod';

export type LlmRequest<T> = {
  model: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  schemaName: string;
};

export type LlmResult<T> = {
  object: T;
  usage: { inputTokens: number; outputTokens: number };
};

export interface Llm {
  generateObject<T>(request: LlmRequest<T>): Promise<LlmResult<T>>;
}

/** Injection token. The value is an Llm, or null when no API key is set. */
export const LLM = Symbol('LLM');

export class AiSdkLlm implements Llm {
  private readonly anthropic;
  private readonly timeoutMs: number;

  // Judge calls on Opus with thinking can take minutes.
  constructor(apiKey: string, options: { timeoutMs?: number } = {}) {
    this.anthropic = createAnthropic({ apiKey });
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  async generateObject<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const result = await generateText({
      model: this.anthropic(request.model),
      system: request.system,
      prompt: request.prompt,
      // No temperature: current Claude models reject sampling parameters; the recordings make evals reproducible.
      abortSignal: AbortSignal.timeout(this.timeoutMs),
      output: Output.object({
        schema: request.schema,
        name: request.schemaName,
      }),
    });
    return {
      object: result.output as T,
      usage: {
        inputTokens: result.usage.inputTokens ?? 0,
        outputTokens: result.usage.outputTokens ?? 0,
      },
    };
  }
}
