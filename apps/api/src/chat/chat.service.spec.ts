import { Logger, NotFoundException } from '@nestjs/common';
import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
import { documentChunks, documents, processes } from '../db/schema.js';
import { DocumentsRepository } from '../documents/documents.repository.js';
import { LlmBudgetExhaustedError } from '../llm/budgeted-llm.js';
import { LlmCacheMissError } from '../llm/file-cached-llm.js';
import type { Llm } from '../llm/llm.js';
import { LlmQuota } from '../matching/llm-quota.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import type { ChatEvent, ChatRequest } from './chat-events.js';
import { ChatService } from './chat.service.js';

const request: ChatRequest = {
  messages: [{ role: 'user', content: '¿cuánta experiencia piden?' }],
};

/** Streams `deltas`, then throws `fail` if given; `hang` waits forever after the first delta. */
function fakeLlm(opts: { deltas?: string[]; fail?: unknown; hang?: boolean }) {
  const state = { returned: false };
  const streamText = vi.fn(() => {
    const deltas = [...(opts.deltas ?? ['Cinco años [1].'])];
    const iterator = {
      next: async (): Promise<IteratorResult<string>> => {
        const value = deltas.shift();
        if (value !== undefined) return { done: false, value };
        if (opts.hang) return new Promise<never>(() => {});
        if (opts.fail) throw opts.fail;
        return { done: true, value: undefined };
      },
      return: async () => {
        state.returned = true;
        return { done: true as const, value: undefined };
      },
    };
    return {
      elements: { [Symbol.asyncIterator]: () => iterator },
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
    };
  });
  return { state, streamText, llm: { streamText } as unknown as Llm };
}

describe('ChatService', () => {
  let db: Db;
  const collect = async (it: AsyncIterable<ChatEvent>) => {
    const out: ChatEvent[] = [];
    for await (const e of it) out.push(e);
    return out;
  };
  const service = (llm: Llm | null, quota = new LlmQuota(5)) =>
    new ChatService(
      new ProcessesRepository(db),
      new DocumentsRepository(db),
      llm,
      quota,
    );

  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(() => db.$client.end());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await db.delete(documents);
    await db.delete(processes);
    await db.insert(processes).values({
      id: 'p1',
      portfolioId: 'P1',
      contentKey: 'k1',
      entity: 'ENTIDAD',
      description: 'Compra de papel',
      modality: 'Mínima cuantía',
      offerDeadline: new Date('2026-12-01T15:00:00Z'),
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
    });
    await db.insert(documents).values({
      id: 'd1',
      portfolioId: 'P1',
      name: 'Pliego.pdf',
      extension: 'pdf',
      source: 'secop',
      url: 'https://x/d1',
      status: 'parsed',
    });
    await db.insert(documentChunks).values({
      documentId: 'd1',
      page: 1,
      ord: 0,
      text: 'Experiencia mínima de cinco años.',
    });
  });

  it('emits sources, then deltas, then done', async () => {
    const fake = fakeLlm({ deltas: ['Cinco ', 'años [1].'] });
    const events = await collect(service(fake.llm).answer('p1', request, {}));
    expect(events).toEqual([
      {
        type: 'sources',
        sources: [
          { n: 1, documentName: 'Pliego.pdf', page: 1, url: 'https://x/d1' },
        ],
      },
      { type: 'delta', text: 'Cinco ' },
      { type: 'delta', text: 'años [1].' },
      { type: 'done', degraded: false },
    ]);
    const call = fake.streamText.mock.calls[0] as unknown as [
      { schemaName: string; system: string },
    ];
    expect(call[0].schemaName).toBe('ProcessChat');
    expect(call[0].system).toContain('Experiencia mínima');
  });

  it('no LLM gives done no-llm and no sources call to the LLM', async () => {
    const events = await collect(service(null).answer('p1', request, {}));
    expect(events.at(-1)).toEqual({
      type: 'done',
      degraded: true,
      cause: 'no-llm',
    });
    expect(events.some((e) => e.type === 'delta')).toBe(false);
  });

  it('quota refused gives rate-limit and makes no LLM call', async () => {
    const fake = fakeLlm({});
    const quota = new LlmQuota(0);
    const events = await collect(
      service(fake.llm, quota).answer('p1', request, { clientKey: '1.1.1.1' }),
    );
    expect(events.at(-1)).toEqual({
      type: 'done',
      degraded: true,
      cause: 'rate-limit',
    });
    expect(fake.streamText).not.toHaveBeenCalled();
  });

  it('budget exhausted gives budget', async () => {
    const fake = fakeLlm({ deltas: [], fail: new LlmBudgetExhaustedError() });
    const events = await collect(service(fake.llm).answer('p1', request, {}));
    expect(events.at(-1)).toEqual({
      type: 'done',
      degraded: true,
      cause: 'budget',
    });
  });

  it('an error after some deltas ends degraded error', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const fake = fakeLlm({ deltas: ['Cinco'], fail: new Error('boom') });
    const events = await collect(service(fake.llm).answer('p1', request, {}));
    expect(events.map((e) => e.type)).toEqual(['sources', 'delta', 'done']);
    expect(events.at(-1)).toEqual({
      type: 'done',
      degraded: true,
      cause: 'error',
    });
  });

  it('a cache miss is rethrown', async () => {
    const fake = fakeLlm({
      deltas: [],
      fail: new LlmCacheMissError({ model: 'm', schemaName: 'ProcessChat' }),
    });
    await expect(
      collect(service(fake.llm).answer('p1', request, {})),
    ).rejects.toBeInstanceOf(LlmCacheMissError);
  });

  it('abort stops pulling', async () => {
    const fake = fakeLlm({ hang: true });
    const controller = new AbortController();
    const events: ChatEvent[] = [];
    for await (const e of service(fake.llm).answer('p1', request, {
      signal: controller.signal,
    })) {
      events.push(e);
      if (e.type === 'delta') controller.abort();
    }
    expect(events.map((e) => e.type)).toEqual(['sources', 'delta']);
    expect(fake.state.returned).toBe(true);
  });

  it('a process without parsed documents still answers from its data with zero sources', async () => {
    await db.delete(documents);
    const fake = fakeLlm({ deltas: ['Papel.'] });
    const events = await collect(service(fake.llm).answer('p1', request, {}));
    expect(events[0]).toEqual({ type: 'sources', sources: [] });
    expect(events.at(-1)).toEqual({ type: 'done', degraded: false });
  });

  it('an unknown process is a 404', async () => {
    await expect(
      collect(service(null).answer('nope', request, {})),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
