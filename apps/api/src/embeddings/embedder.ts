import { config } from '../config.js';

/** Turns texts into vectors. Later parts use it to embed the profile query live. */
export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
}

/** Injection token for the Embedder (interfaces do not exist at runtime). */
export const EMBEDDER = Symbol('Embedder');

export const EMBEDDING_MODEL = 'bge-m3';
const EMBED_TEXT_MAX_CHARS = 1000;
/** A full batch takes well under a minute on CPU; five minutes means Ollama is stuck. */
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

/** The part of a description that gets embedded. */
export function embedText(description: string): string {
  // Array.from iterates by code point, so an emoji at the boundary is not cut in half.
  return Array.from(description).slice(0, EMBED_TEXT_MAX_CHARS).join('');
}

export class OllamaEmbedder implements Embedder {
  constructor(
    private readonly baseUrl: string = config.ollamaUrl,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    const response = await this.fetchFn(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: EMBEDDING_MODEL, input: texts }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = (await response.text()).slice(0, 300);
      throw new Error(`Ollama embed failed with ${response.status}: ${body}`);
    }
    const { embeddings } = (await response.json()) as {
      embeddings?: number[][];
    };
    if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
      throw new Error(
        `Ollama returned ${embeddings?.length ?? 0} embeddings for ${texts.length} texts`,
      );
    }
    return embeddings;
  }
}
