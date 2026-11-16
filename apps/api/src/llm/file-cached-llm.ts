import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readRecorded, writeAtomic } from '../common/atomic-write.js';
import type { Llm, LlmRequest, LlmResult } from './llm.js';

/** File name (without .json) under which an answer to `request` is recorded. */
export function llmCacheKey(request: {
  model: string;
  system: string;
  prompt: string;
  schemaName: string;
}): string {
  const { model, system, prompt, schemaName } = request;
  return createHash('sha256')
    .update(JSON.stringify([model, system, prompt, schemaName]))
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

  private read<T>(file: string, request: LlmRequest<T>): LlmResult<T> | null {
    const recorded = readRecorded(file, RecordedSchema);
    if (!recorded) return null;
    const parsed = request.schema.safeParse(recorded.object);
    if (!parsed.success) return null; // no longer fits the answer schema: a miss
    return { object: parsed.data, usage: recorded.usage };
  }
}
