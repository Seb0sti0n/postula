import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ model, schemaName, ...result }, null, 2) + '\n',
    );
    renameSync(tmp, file);
    return result;
  }

  private read<T>(file: string, request: LlmRequest<T>): LlmResult<T> | null {
    try {
      const recorded = JSON.parse(readFileSync(file, 'utf8'));
      const parsed = request.schema.safeParse(recorded.object);
      if (!parsed.success) return null;
      return { object: parsed.data, usage: recorded.usage };
    } catch {
      return null; // missing or unreadable file is a miss
    }
  }
}
