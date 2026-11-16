import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/db.module.js';
import { llmCalls } from '../db/schema.js';
import { openTestDb } from '../../test/test-db.js';
import { BudgetedLlm, LlmBudgetExhaustedError } from './budgeted-llm.js';
import { llmStream, MAX_OUTPUT_TOKENS, type Llm } from './llm.js';

const MODEL = 'claude-haiku-5-5';
const request = {
  model: MODEL,
  system: 's',
  prompt: 'p',
  schema: z.string(),
  schemaName: 'thing',
};
const arrayRequest = {
  model: MODEL,
  system: 's',
  prompt: 'p',
  element: z.number(),
  schemaName: 'things',
};

const textRequest = {
  model: MODEL,
  system: 's',
  messages: [
    { role: 'user' as const, content: 'a' },
    { role: 'assistant' as const, content: 'b' },
    { role: 'user' as const, content: 'c'.repeat(2996) },
  ],
  schemaName: 'ProcessChat',
};

describe('BudgetedLlm', () => {
  let db: Db;
  const calls: string[] = [];
  const inner: Llm = {
    async generateObject() {
      calls.push('generate');
      return {
        object: 'x' as never,
        usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      };
    },
    streamText() {
      calls.push('text');
      async function* source() {
        yield 'a';
        yield 'b';
      }
      return llmStream(source(), async () => ({
        inputTokens: 1_000_000,
        outputTokens: 0,
      }));
    },
    streamArray() {
      calls.push('stream');
      async function* source() {
        yield 1 as never;
        yield 2 as never;
      }
      return llmStream(source(), async () => ({
        inputTokens: 1_000_000,
        outputTokens: 0,
      }));
    },
  };
  const seed = (costUsd: string, at: string) =>
    db.insert(llmCalls).values({
      at: new Date(at),
      model: MODEL,
      purpose: 'seed',
      inputTokens: 0,
      outputTokens: 0,
      costUsd,
    });
  const now = () => new Date('2026-11-15T12:00:00Z');
  const make = () => new BudgetedLlm(inner, db, 10, now);

  beforeAll(async () => {
    db = await openTestDb();
  });
  beforeEach(async () => {
    calls.length = 0;
    await db.execute(sql`truncate table llm_calls`);
  });
  afterAll(async () => {
    await db.$client.end();
  });

  it('records each call with its cost', async () => {
    await make().generateObject(request);
    const rows = await db.select().from(llmCalls);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      model: MODEL,
      purpose: 'thing',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(Number(rows[0].costUsd)).toBeCloseTo(0.6, 6);
  });

  it('refuses at 90% of the budget', async () => {
    await seed('9.00', '2026-11-10T00:00:00Z');
    await expect(make().generateObject(request)).rejects.toBeInstanceOf(
      LlmBudgetExhaustedError,
    );
    expect(calls).toEqual([]);
  });

  it('allows just below 90%', async () => {
    await seed('8.99', '2026-11-10T00:00:00Z');
    await make().generateObject(request);
    expect(calls).toEqual(['generate']);
  });

  it('counts only the current Bogota month', async () => {
    // 2026-10-31 23:30 Bogota = 2026-11-01 04:30 UTC: October's spend.
    await seed('9.50', '2026-11-01T04:30:00Z');
    const nov1 = new BudgetedLlm(
      inner,
      db,
      10,
      () => new Date('2026-11-01T12:00:00Z'),
    );
    await nov1.generateObject(request);
    expect(calls).toEqual(['generate']);
    // 2026-11-01 00:30 Bogota = 05:30 UTC: November's spend.
    await seed('9.50', '2026-11-01T05:30:00Z');
    await expect(nov1.generateObject(request)).rejects.toBeInstanceOf(
      LlmBudgetExhaustedError,
    );
  });

  it('records a stream when it is fully consumed', async () => {
    const stream = make().streamArray(arrayRequest);
    for await (const _ of stream.elements);
    await stream.usage;
    const rows = await db.select().from(llmCalls);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].costUsd)).toBeCloseTo(0.1, 6);
  });

  it('books an estimate when the consumer stops early, so abandoning is never free', async () => {
    const stream = make().streamArray({
      ...arrayRequest,
      prompt: 'p'.repeat(2999),
    });
    for await (const _ of stream.elements) break;
    await stream.usage;
    const rows = await db.select().from(llmCalls);
    expect(rows).toHaveLength(1);
    // (1 + 2999) / 3 characters per token; output at the cap.
    expect(rows[0]).toMatchObject({
      inputTokens: 1000,
      outputTokens: MAX_OUTPUT_TOKENS,
    });
  });

  it('books an estimate when the call is aborted after it started', async () => {
    const controller = new AbortController();
    const aborted = new BudgetedLlm(
      {
        ...inner,
        streamArray: () =>
          llmStream(
            (async function* () {
              yield 1 as never;
              controller.abort();
              throw new DOMException('aborted', 'AbortError');
            })(),
            async () => ({ inputTokens: 0, outputTokens: 0 }),
          ),
      },
      db,
      10,
      now,
    );
    const stream = aborted.streamArray({
      ...arrayRequest,
      signal: controller.signal,
    });
    await expect(async () => {
      for await (const _ of stream.elements);
    }).rejects.toThrow('aborted');
    const rows = await db.select().from(llmCalls);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].costUsd)).toBeGreaterThan(0);
  });

  it('records nothing when a stream fails before its first element', async () => {
    const failing = new BudgetedLlm(
      {
        ...inner,
        streamArray: () =>
          llmStream(
            {
              [Symbol.asyncIterator]: () => ({
                next: () => Promise.reject(new Error('overloaded')),
              }),
            },
            async () => ({ inputTokens: 0, outputTokens: 0 }),
          ),
      },
      db,
      10,
      now,
    );
    const stream = failing.streamArray(arrayRequest);
    await expect(async () => {
      for await (const _ of stream.elements);
    }).rejects.toThrow('overloaded');
    expect(await db.select().from(llmCalls)).toHaveLength(0);
  });

  it('records a completed text stream', async () => {
    const stream = make().streamText(textRequest);
    for await (const _ of stream.elements);
    await stream.usage;
    const rows = await db.select().from(llmCalls);
    expect(rows).toHaveLength(1);
    expect(rows[0].purpose).toBe('ProcessChat');
    expect(Number(rows[0].costUsd)).toBeCloseTo(0.1, 6);
  });

  it('refuses a text stream over budget on the first pull', async () => {
    await seed('9.00', '2026-11-10T00:00:00Z');
    const stream = make().streamText(textRequest);
    await expect(
      stream.elements[Symbol.asyncIterator]().next(),
    ).rejects.toBeInstanceOf(LlmBudgetExhaustedError);
    expect(calls).toEqual([]);
  });

  it('books an estimate for an abandoned text stream counting every message', async () => {
    const stream = make().streamText(textRequest);
    for await (const _ of stream.elements) break;
    await stream.usage;
    const rows = await db.select().from(llmCalls);
    expect(rows).toHaveLength(1);
    // (1 system + 1 + 1 + 2996) / 3 characters per token; output at the cap.
    expect(rows[0]).toMatchObject({
      inputTokens: 1000,
      outputTokens: MAX_OUTPUT_TOKENS,
    });
  });

  it('refuses a stream over budget on the first pull', async () => {
    await seed('9.00', '2026-11-10T00:00:00Z');
    const stream = make().streamArray(arrayRequest);
    await expect(
      stream.elements[Symbol.asyncIterator]().next(),
    ).rejects.toBeInstanceOf(LlmBudgetExhaustedError);
    expect(calls).toEqual([]);
    await expect(stream.usage).resolves.toEqual({
      inputTokens: 0,
      outputTokens: 0,
    });
  });

  it("ignores next month's spend at the end of the Bogota month", async () => {
    // 2026-11-30 23:59 Bogota = 2026-12-01 04:59 UTC, still November.
    const lastMinute = new BudgetedLlm(
      inner,
      db,
      10,
      () => new Date('2026-12-01T04:59:00Z'),
    );
    // 2026-12-01 00:00 Bogota = 05:00 UTC: December's spend.
    await seed('9.50', '2026-12-01T05:00:00Z');
    await lastMinute.generateObject(request);
    expect(calls).toEqual(['generate']);
    // 2026-11-30 23:58 Bogota: November's spend.
    await seed('9.50', '2026-12-01T04:58:00Z');
    await expect(lastMinute.generateObject(request)).rejects.toBeInstanceOf(
      LlmBudgetExhaustedError,
    );
  });

  it('records nothing when a call fails', async () => {
    const failing = new BudgetedLlm(
      { ...inner, generateObject: () => Promise.reject(new Error('boom')) },
      db,
      10,
      now,
    );
    await expect(failing.generateObject(request)).rejects.toThrow('boom');
    expect(await db.select().from(llmCalls)).toHaveLength(0);
  });

  it('does not throw into the caller when the insert fails', async () => {
    const broken = Object.create(db, {
      insert: {
        value: () => ({ values: () => Promise.reject(new Error('db down')) }),
      },
    });
    const llm = new BudgetedLlm(inner, broken, 10, now);
    await expect(llm.generateObject(request)).resolves.toMatchObject({
      object: 'x',
    });
  });
});
