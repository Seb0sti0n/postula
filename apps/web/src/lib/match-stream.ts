import type { MatchEvent } from './api-types';

/** Reads an NDJSON body, one checked event per line; throws on bad JSON or a failed check. */
export async function* readNdjson<E>(
  body: ReadableStream<Uint8Array>,
  isEvent: (value: unknown) => value is E,
): AsyncIterable<E> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  const parse = (line: string): E => {
    const value: unknown = JSON.parse(line); // throws on invalid JSON
    if (!isEvent(value)) throw new Error(`Unknown stream event: ${line}`);
    return value;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      finished = done;
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop()!;
      for (const line of lines) if (line.trim()) yield parse(line);
      if (done) return;
    }
  } finally {
    // An early stop or a bad line must close the response, so the API aborts its LLM call.
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const isMatchEvent = (v: unknown): v is MatchEvent => {
  const type = (v as { type?: unknown } | null)?.type;
  return type === 'candidates' || type === 'match' || type === 'done';
};

/** Reads the API's NDJSON match stream, one event per line. */
export const readMatchStream = (
  body: ReadableStream<Uint8Array>,
): AsyncIterable<MatchEvent> => readNdjson(body, isMatchEvent);
