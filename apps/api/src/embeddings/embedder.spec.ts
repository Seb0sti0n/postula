import { embedText, OllamaEmbedder } from './embedder.js';

function fakeFetch(response: Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = ((url: string | URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return Promise.resolve(response);
  }) as typeof fetch;
  return { fetchFn, calls };
}

describe('embedText', () => {
  it('keeps the first 1000 characters', () => {
    expect(embedText('a'.repeat(1500))).toBe('a'.repeat(1000));
    expect(embedText('corto')).toBe('corto');
  });

  it('does not cut a character in half', () => {
    const text = 'a'.repeat(999) + '😀' + 'b';

    expect(embedText(text)).toBe('a'.repeat(999) + '😀');
  });
});

describe('OllamaEmbedder', () => {
  it('posts the texts to bge-m3 and returns the vectors', async () => {
    const { fetchFn, calls } = fakeFetch(
      Response.json({
        embeddings: [
          [0.1, 0.2],
          [0.3, 0.4],
        ],
      }),
    );

    const vectors = await new OllamaEmbedder(
      'http://ollama:11434',
      fetchFn,
    ).embed(['uno', 'dos']);

    expect(vectors).toEqual([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
    expect(calls[0].url).toBe('http://ollama:11434/api/embed');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      model: 'bge-m3',
      input: ['uno', 'dos'],
    });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it('throws on an HTTP error', async () => {
    const { fetchFn } = fakeFetch(
      new Response('model "bge-m3" not found', { status: 404 }),
    );

    await expect(
      new OllamaEmbedder('http://ollama:11434', fetchFn).embed(['uno']),
    ).rejects.toThrow(/404.*not found/);
  });

  it('throws when it gets fewer vectors than texts', async () => {
    const { fetchFn } = fakeFetch(Response.json({ embeddings: [[0.1]] }));

    await expect(
      new OllamaEmbedder('http://ollama:11434', fetchFn).embed(['uno', 'dos']),
    ).rejects.toThrow(/1 embeddings for 2 texts/);
  });
});
