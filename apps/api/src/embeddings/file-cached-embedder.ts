import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
    try {
      return JSON.parse(readFileSync(this.file(text), 'utf8'));
    } catch {
      return null; // missing or unreadable file is a miss
    }
  }

  private write(text: string, vector: number[]): void {
    const file = this.file(text);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(vector));
    renameSync(tmp, file);
  }
}
