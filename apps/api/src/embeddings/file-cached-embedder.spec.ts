import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Embedder } from './embedder.js';
import {
  EmbeddingCacheMissError,
  FileCachedEmbedder,
} from './file-cached-embedder.js';

class Fake implements Embedder {
  calls: string[][] = [];
  embed(texts: string[]): Promise<number[][]> {
    this.calls.push(texts);
    return Promise.resolve(texts.map((t) => [t.length, 0.5]));
  }
}

describe('FileCachedEmbedder', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'emb-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('calls the inner embedder once per new text and reuses the file', async () => {
    const inner = new Fake();
    const cached = new FileCachedEmbedder(inner, dir);
    expect(await cached.embed(['hola'])).toEqual([[4, 0.5]]);
    expect(await cached.embed(['hola'])).toEqual([[4, 0.5]]);
    expect(inner.calls).toEqual([['hola']]);
    expect(readdirSync(dir)).toHaveLength(1);
  });

  it('preserves the order of a mixed hit-and-miss batch', async () => {
    const inner = new Fake();
    const cached = new FileCachedEmbedder(inner, dir);
    await cached.embed(['bb']);
    expect(await cached.embed(['a', 'bb', 'ccc'])).toEqual([
      [1, 0.5],
      [2, 0.5],
      [3, 0.5],
    ]);
    expect(inner.calls[1]).toEqual(['a', 'ccc']);
  });

  it('offline miss throws EmbeddingCacheMissError', async () => {
    await expect(
      new FileCachedEmbedder(null, dir).embed(['x']),
    ).rejects.toThrow(EmbeddingCacheMissError);
  });

  it.each([
    ['invalid JSON', '{not json'],
    ['a wrong stored shape', '{"a":1}'],
    ['non-numeric entries', '["a"]'],
  ])('%s is an error naming the file, not a miss', async (_, content) => {
    const inner = new Fake();
    await new FileCachedEmbedder(inner, dir).embed(['hola']);
    const [file] = readdirSync(dir);
    writeFileSync(join(dir, file), content);
    const error = await new FileCachedEmbedder(inner, dir)
      .embed(['hola'])
      .catch((e) => e);
    expect(error).not.toBeInstanceOf(EmbeddingCacheMissError);
    expect(error.message).toContain(file);
    expect(error.message).toMatch(/delete/i);
    expect(inner.calls).toHaveLength(1);
  });
});
