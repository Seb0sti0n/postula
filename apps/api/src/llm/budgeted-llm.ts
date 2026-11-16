import { Logger } from '@nestjs/common';
import { and, gte, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import { llmCalls } from '../db/schema.js';
import type {
  Llm,
  LlmArrayRequest,
  LlmRequest,
  LlmResult,
  LlmStream,
  LlmTextRequest,
} from './llm.js';
import { MAX_OUTPUT_TOKENS } from './llm.js';
import { costUsd } from './prices.js';

export class LlmBudgetExhaustedError extends Error {
  constructor() {
    super('Monthly LLM budget reached');
    this.name = 'LlmBudgetExhaustedError';
  }
}

type Usage = LlmResult<unknown>['usage'];

/** What a started call that reported nothing may have cost: about 3 characters per token in, the cap out. */
function worstCase(inputChars: number): Usage {
  return {
    inputTokens: Math.ceil(inputChars / 3),
    outputTokens: MAX_OUTPUT_TOKENS,
  };
}

/** Bogota is UTC-5 all year (no DST): its month starts at 05:00 UTC on the 1st. */
function bogotaMonthBounds(now: Date): [Date, Date] {
  const bogota = new Date(now.getTime() - 5 * 3_600_000);
  const y = bogota.getUTCFullYear();
  const m = bogota.getUTCMonth();
  return [new Date(Date.UTC(y, m, 1, 5)), new Date(Date.UTC(y, m + 1, 1, 5))];
}

/**
 * Records every call's cost in `llm_calls` and refuses new calls once the
 * Bogota calendar month's spend reaches 90% of the budget.
 * A refused stream throws on its first pull, not synchronously.
 */
export class BudgetedLlm implements Llm {
  private readonly logger = new Logger(BudgetedLlm.name);

  constructor(
    private readonly inner: Llm,
    private readonly db: Db,
    private readonly budgetUsd: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async generateObject<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    await this.assertWithinBudget();
    const result = await this.inner.generateObject(request);
    await this.record(request.model, request.schemaName, result.usage);
    return result;
  }

  streamArray<T>(request: LlmArrayRequest<T>): LlmStream<T> {
    return this.budgeted(
      request,
      request.system.length + request.prompt.length,
      () => this.inner.streamArray(request),
    );
  }

  streamText(request: LlmTextRequest): LlmStream<string> {
    const chars = request.messages.reduce(
      (sum, m) => sum + m.content.length,
      request.system.length,
    );
    return this.budgeted(request, chars, () => this.inner.streamText(request));
  }

  /** Budget check, recording and worst-case booking shared by every stream kind. */
  private budgeted<T>(
    request: { model: string; schemaName: string; signal?: AbortSignal },
    inputChars: number,
    open: () => LlmStream<T>,
  ): LlmStream<T> {
    // shortcut: usage stays pending if the consumer never pulls; nothing was spent then.
    let settle!: (usage: Usage) => void;
    const usage = new Promise<Usage>((resolve) => (settle = resolve));
    const check = () => this.assertWithinBudget();
    const record = (used: Usage) =>
      this.record(request.model, request.schemaName, used);
    async function* elements() {
      try {
        await check();
      } catch (error) {
        settle({ inputTokens: 0, outputTokens: 0 });
        throw error;
      }
      const stream = open();
      let completed = false;
      let failed = false;
      let started = false;
      try {
        for await (const element of stream.elements) {
          started = true;
          yield element;
        }
        completed = true;
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        // Reaches here on completion, error and early stop (return() unwinds the loop).
        const used = await stream.usage;
        const reported = used.inputTokens + used.outputTokens > 0;
        // Abandoning a call must never be cheaper on the ledger than finishing it.
        // A failure before the first element is not billed, so it books nothing.
        const abandoned = started || !failed || request.signal?.aborted;
        if (completed || reported) await record(used);
        else if (abandoned) await record(worstCase(inputChars));
        settle(used);
      }
    }
    return { elements: elements(), usage };
  }

  private async assertWithinBudget(): Promise<void> {
    const [start, next] = bogotaMonthBounds(this.now());
    // shortcut: two in-flight requests can both pass the check near the line; the overshoot is one call each and the provider console limit is the backstop. Upgrade to a row lock if traffic grows.
    const [row] = await this.db
      .select({ spent: sql<string>`coalesce(sum(${llmCalls.costUsd}), 0)` })
      .from(llmCalls)
      .where(and(gte(llmCalls.at, start), lt(llmCalls.at, next)));
    if (Number(row.spent) >= 0.9 * this.budgetUsd)
      throw new LlmBudgetExhaustedError();
  }

  /** Never throws: a ledger failure must not break the answer the caller already paid for. */
  private async record(
    model: string,
    purpose: string,
    usage: Usage,
  ): Promise<void> {
    try {
      await this.db.insert(llmCalls).values({
        at: this.now(),
        model,
        purpose,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        costUsd: costUsd(model, usage).toFixed(6),
      });
    } catch (error) {
      this.logger.error(`Could not record LLM spend for ${purpose}`, error);
    }
  }
}
