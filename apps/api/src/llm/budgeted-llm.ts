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
} from './llm.js';
import { costUsd } from './prices.js';

export class LlmBudgetExhaustedError extends Error {
  constructor() {
    super('Monthly LLM budget reached');
    this.name = 'LlmBudgetExhaustedError';
  }
}

type Usage = LlmResult<unknown>['usage'];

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
    // shortcut: usage stays pending if the consumer never pulls; nothing was spent then.
    let settle!: (usage: Usage) => void;
    const usage = new Promise<Usage>((resolve) => (settle = resolve));
    const inner = this.inner;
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
      const stream = inner.streamArray(request);
      let failed = false;
      try {
        yield* stream.elements;
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        // Reaches here on completion, error and early stop (return() unwinds yield*).
        const used = await stream.usage;
        if (!failed || used.inputTokens + used.outputTokens > 0)
          await record(used);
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
