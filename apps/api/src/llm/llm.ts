import { createAnthropic } from '@ai-sdk/anthropic';
import { generateText, Output, streamText } from 'ai';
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

export type LlmArrayRequest<T> = {
  model: string;
  system: string;
  prompt: string;
  element: z.ZodType<T>;
  schemaName: string;
  /** Aborts the call when it fires. */
  signal?: AbortSignal;
};

export type LlmMessage = { role: 'user' | 'assistant'; content: string };

export type LlmTextRequest = {
  model: string;
  system: string;
  messages: LlmMessage[];
  /** Names the purpose in the ledger, e.g. 'ProcessChat'. */
  schemaName: string;
  /** Aborts the call when it fires. */
  signal?: AbortSignal;
};

/** `usage` settles once `elements` is consumed, fails or is abandoned; it stays pending while nobody reads `elements`. */
export type LlmStream<T> = {
  elements: AsyncIterable<T>;
  usage: Promise<LlmResult<unknown>['usage']>;
};

export interface Llm {
  generateObject<T>(request: LlmRequest<T>): Promise<LlmResult<T>>;
  streamArray<T>(request: LlmArrayRequest<T>): LlmStream<T>;
  /** Elements are text deltas. */
  streamText(request: LlmTextRequest): LlmStream<string>;
}

type Usage = LlmResult<unknown>['usage'];
const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0 };

/**
 * Wraps `source` so `usage` always settles: `finalUsage()` after a normal end,
 * zeros when the stream errors or the consumer stops early. `onAbandon` runs
 * when the stream does not end normally.
 */
export function llmStream<T>(
  source: AsyncIterable<T>,
  finalUsage: () => Promise<Usage>,
  onAbandon: () => void = () => {},
): LlmStream<T> {
  let settle!: (usage: Usage) => void;
  const usage = new Promise<Usage>((resolve) => (settle = resolve));
  let ended = false;
  const abandon = () => {
    if (!ended) onAbandon();
    ended = true;
    settle(NO_USAGE); // no-op after a normal end
  };
  async function* elements() {
    try {
      yield* source;
      ended = true;
      settle(await finalUsage());
    } finally {
      abandon();
    }
  }
  const iterator = elements();
  // return() before the first next() skips the generator's finally.
  const stop = iterator.return.bind(iterator);
  iterator.return = (value) => {
    abandon();
    return stop(value);
  };
  return { elements: iterator, usage };
}

/** Caps every answer, so a prompt (which carries the visitor's description) can't run up a long, costly reply. */
export const MAX_OUTPUT_TOKENS = 8_000;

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
      maxOutputTokens: MAX_OUTPUT_TOKENS,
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

  streamArray<T>(request: LlmArrayRequest<T>): LlmStream<T> {
    const call = this.startStream(request.signal);
    const result = streamText({
      model: this.anthropic(request.model),
      system: request.system,
      prompt: request.prompt,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: call.abortSignal,
      output: Output.array({
        element: request.element,
        name: request.schemaName,
      }),
      onError: call.onError,
    });
    async function* elements() {
      yield* result.elementStream;
      call.throwIfFailed();
      await result.output; // a cut-off or invalid answer must not count as complete
    }
    return llmStream(elements(), () => settledUsage(result), call.stop);
  }

  streamText(request: LlmTextRequest): LlmStream<string> {
    const call = this.startStream(request.signal);
    const result = streamText({
      model: this.anthropic(request.model),
      system: request.system,
      messages: request.messages,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: call.abortSignal,
      onError: call.onError,
    });
    async function* elements() {
      yield* result.textStream;
      call.throwIfFailed();
    }
    return llmStream(elements(), () => settledUsage(result), call.stop);
  }

  /** The abort wiring and error capture both streams share. */
  private startStream(signal?: AbortSignal) {
    let failure: { error: unknown } | null = null;
    const stopped = new AbortController();
    return {
      abortSignal: AbortSignal.any([
        stopped.signal,
        AbortSignal.timeout(this.timeoutMs),
        ...(signal ? [signal] : []),
      ]),
      // streamText reports errors here and just ends the stream.
      onError: (event: { error: unknown }) => {
        failure = event;
      },
      throwIfFailed: () => {
        if (failure) throw failure.error;
      },
      // An abandoned stream reports zeros; BudgetedLlm books an estimate for it.
      stop: () => stopped.abort(),
    };
  }
}

async function settledUsage(result: {
  usage: PromiseLike<{ inputTokens?: number; outputTokens?: number }>;
}): Promise<Usage> {
  const usage = await result.usage;
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
  };
}
