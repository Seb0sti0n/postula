import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { config } from '../config.js';
import {
  DocumentsRepository,
  type ChunkHit,
} from '../documents/documents.repository.js';
import { LlmBudgetExhaustedError } from '../llm/budgeted-llm.js';
import { LlmCacheMissError } from '../llm/file-cached-llm.js';
import { LLM, type Llm } from '../llm/llm.js';
import { CHAT_QUOTA, LlmQuota, quotaKey } from '../matching/llm-quota.js';
import type { DegradedCause } from '../matching/match-events.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { buildChatSystem, lastMessages } from './chat-prompt.js';
import type { ChatEvent, ChatRequest } from './chat-events.js';

/** How many excerpts the model sees. */
export const CHAT_SOURCES = 8;

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly processes: ProcessesRepository,
    private readonly documents: DocumentsRepository,
    @Inject(LLM) private readonly llm: Llm | null,
    @Inject(CHAT_QUOTA) private readonly quota: LlmQuota,
  ) {}

  /** `sources`, then text deltas citing them as `[n]`, then one `done` (none when `signal` aborts). */
  async *answer(
    processId: string,
    request: ChatRequest,
    options: { clientKey?: string; signal?: AbortSignal } = {},
  ): AsyncGenerator<ChatEvent> {
    const { signal } = options;
    const process = await this.processes.findById(processId);
    if (!process)
      throw new NotFoundException({ message: 'Proceso no encontrado' });
    let cause: DegradedCause | null = this.llm ? null : 'no-llm';
    if (
      this.llm &&
      !this.quota.tryTake(quotaKey(options.clientKey), new Date())
    )
      cause = 'rate-limit';
    const question = request.messages.at(-1)!.content;
    const hits: ChunkHit[] = process.portfolioId
      ? await this.documents.searchChunks(
          process.portfolioId,
          request.clientId ?? null,
          question,
          CHAT_SOURCES,
        )
      : [];
    yield {
      type: 'sources',
      sources: hits.map((h, i) => ({
        n: i + 1,
        documentName: h.documentName,
        page: h.page,
        url: h.documentUrl,
      })),
    };
    if (cause) return yield { type: 'done', degraded: true, cause };
    const deltas = this.llm!.streamText({
      model: config.rerankModel,
      system: buildChatSystem(
        process,
        hits,
        request.profile,
        request.qualifications,
      ),
      messages: lastMessages(request.messages),
      schemaName: 'ProcessChat',
      signal,
    }).elements[Symbol.asyncIterator]();
    const aborted = new Promise<'aborted'>((resolve) => {
      if (signal?.aborted) resolve('aborted');
      signal?.addEventListener('abort', () => resolve('aborted'), {
        once: true,
      });
    });
    let sent = 0;
    try {
      for (;;) {
        const next = await Promise.race([deltas.next(), aborted]);
        if (next === 'aborted') return;
        if (next.done) break;
        sent++;
        yield { type: 'delta', text: next.value };
      }
    } catch (error) {
      if (error instanceof LlmCacheMissError) throw error;
      if (signal?.aborted) return;
      if (error instanceof LlmBudgetExhaustedError)
        return yield { type: 'done', degraded: true, cause: 'budget' };
      this.logger.error(
        `Chat failed after ${sent} deltas: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return yield { type: 'done', degraded: true, cause: 'error' };
    } finally {
      const closing = deltas.return?.()?.catch(() => {});
      // An aborted pull may never settle; do not wait for it.
      if (!signal?.aborted) await closing;
    }
    yield { type: 'done', degraded: false };
  }
}
