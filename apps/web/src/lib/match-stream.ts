import type { MatchEvent } from './api-types';

function parseLine(line: string): MatchEvent {
  const event = JSON.parse(line) as MatchEvent; // throws on invalid JSON
  const type = (event as { type?: unknown } | null)?.type;
  if (type !== 'candidates' && type !== 'match' && type !== 'done') {
    throw new Error(`Unknown match event type: ${String(type)}`);
  }
  return event;
}

/** Reads the API's NDJSON match stream, one event per line. */
export async function* readMatchStream(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<MatchEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      finished = done;
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop()!;
      for (const line of lines) if (line.trim()) yield parseLine(line);
      if (done) return;
    }
  } finally {
    // An early stop or a bad line must close the response, so the API aborts its LLM call.
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
