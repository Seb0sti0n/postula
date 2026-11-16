import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readRecorded, writeAtomic } from '../common/atomic-write.js';
import {
  llmStream,
  type Llm,
  type LlmArrayRequest,
  type LlmMessage,
  type LlmRequest,
  type LlmResult,
  type LlmStream,
  type LlmTextRequest,
} from './llm.js';

/** File name (without .json) under which an answer to `request` is recorded. */
export function llmCacheKey(
  request: { model: string; system: string; schemaName: string } & (
    { prompt: string } | { messages: LlmMessage[] }
  ),
): string {
  const { model, system, schemaName } = request;
  const input = 'messages' in request ? request.messages : request.prompt;
  return createHash('sha256')
    .update(JSON.stringify([model, system, input, schemaName]))
    .digest('hex');
}

export class LlmCacheMissError extends Error {
  constructor(request: { model: string; schemaName: string }) {
    super(
      `No recorded LLM answer for ${request.schemaName} (${request.model}). ` +
        `Record it with \`pnpm eval judge\` (judgments) or \`pnpm eval run --record\` (re-ranking).`,
    );
    this.name = 'LlmCacheMissError';
  }
}

const RecordedSchema = z
  .object({
    object: z.unknown(),
    usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
  })
  .refine((r) => 'object' in r);

const RecordedArraySchema = z.object({
  elements: z.array(z.unknown()),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
});

const RecordedTextSchema = z.object({
  deltas: z.array(z.string()),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
});

/** Replays recorded answers from `dir`; calls `inner` (when not null) on a miss and records it. */
export class FileCachedLlm implements Llm {
  constructor(
    private readonly inner: Llm | null,
    private readonly dir: string,
  ) {}

  async generateObject<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const { model, schemaName } = request;
    const file = join(this.dir, `${llmCacheKey(request)}.json`);

    const hit = this.read(file, request);
    if (hit) return hit;
    if (!this.inner) throw new LlmCacheMissError(request);

    const result = await this.inner.generateObject(request);
    mkdirSync(this.dir, { recursive: true });
    writeAtomic(
      file,
      JSON.stringify({ model, schemaName, ...result }, null, 2) + '\n',
    );
    return result;
  }

  /** Like generateObject, but records only a stream that completes. */
  streamArray<T>(request: LlmArrayRequest<T>): LlmStream<T> {
    const { model, schemaName } = request;
    const file = join(this.dir, `${llmCacheKey(request)}.json`);
    const { inner, dir } = this;
    let usage = { inputTokens: 0, outputTokens: 0 };

    async function* elements() {
      const recorded = readRecorded(file, RecordedArraySchema);
      const parsed =
        recorded && z.array(request.element).safeParse(recorded.elements);
      if (recorded && parsed?.success) {
        usage = recorded.usage;
        yield* parsed.data;
        return;
      }
      if (!inner) throw new LlmCacheMissError(request);

      const stream = inner.streamArray(request);
      const out: T[] = [];
      for await (const element of stream.elements) {
        out.push(element);
        yield element;
      }
      usage = await stream.usage;
      mkdirSync(dir, { recursive: true });
      writeAtomic(
        file,
        JSON.stringify({ model, schemaName, elements: out, usage }, null, 2) +
          '\n',
      );
    }
    return llmStream(elements(), async () => usage);
  }

  /** Like streamArray: records only a stream that completes. */
  streamText(request: LlmTextRequest): LlmStream<string> {
    const { model, schemaName } = request;
    const file = join(this.dir, `${llmCacheKey(request)}.json`);
    const { inner, dir } = this;
    let usage = { inputTokens: 0, outputTokens: 0 };

    async function* elements() {
      const recorded = readRecorded(file, RecordedTextSchema);
      if (recorded) {
        usage = recorded.usage;
        yield* recorded.deltas;
        return;
      }
      if (!inner) throw new LlmCacheMissError(request);

      const stream = inner.streamText(request);
      const deltas: string[] = [];
      for await (const delta of stream.elements) {
        deltas.push(delta);
        yield delta;
      }
      usage = await stream.usage;
      mkdirSync(dir, { recursive: true });
      writeAtomic(
        file,
        JSON.stringify({ model, schemaName, deltas, usage }, null, 2) + '\n',
      );
    }
    return llmStream(elements(), async () => usage);
  }

  private read<T>(file: string, request: LlmRequest<T>): LlmResult<T> | null {
    const recorded = readRecorded(file, RecordedSchema);
    if (!recorded) return null;
    const parsed = request.schema.safeParse(recorded.object);
    if (!parsed.success) return null; // no longer fits the answer schema: a miss
    return { object: parsed.data, usage: recorded.usage };
  }
}
