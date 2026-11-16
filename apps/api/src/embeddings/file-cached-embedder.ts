import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readRecorded, writeAtomic } from '../common/atomic-write.js';
import { EMBEDDING_MODEL, type Embedder } from './embedder.js';

export class EmbeddingCacheMissError extends Error {
  constructor(text: string) {
    super(
      `No recorded embedding for "${text.slice(0, 60)}". ` +
        `Record it by running the eval with Ollama available.`,
    );
    this.name = 'EmbeddingCacheMissError';
  }
}

/** Replays recorded embeddings from `dir`; embeds misses with `inner` (when not null) and records them. */
export class FileCachedEmbedder implements Embedder {
  constructor(
    private readonly inner: Embedder | null,
    private readonly dir: string,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    const result: (number[] | null)[] = texts.map((t) => this.read(t));
    const missing = [...new Set(texts.filter((_, i) => result[i] === null))];
    if (missing.length === 0) return result as number[][];
    if (!this.inner) throw new EmbeddingCacheMissError(missing[0]);

    const vectors = await this.inner.embed(missing);
    mkdirSync(this.dir, { recursive: true });
    missing.forEach((text, i) => this.write(text, vectors[i]));
    const byText = new Map(missing.map((t, i) => [t, vectors[i]]));
    return texts.map((t, i) => result[i] ?? byText.get(t)!);
  }

  private file(text: string): string {
    const key = createHash('sha256')
      .update(`${EMBEDDING_MODEL}\n${text}`)
      .digest('hex');
    return join(this.dir, `${key}.json`);
  }

  private read(text: string): number[] | null {
    return readRecorded(this.file(text), z.array(z.number()));
  }

  private write(text: string, vector: number[]): void {
    writeAtomic(this.file(text), JSON.stringify(vector));
  }
}
