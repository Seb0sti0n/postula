import type { Logger } from '@nestjs/common';
import type { Response } from 'express';

/**
 * Writes one JSON line per event as `events` produces it. Closing the response aborts the signal
 * given to `events`. Before the first event an error propagates (a plain 500); after it, the stream just ends.
 */
export async function streamNdjson<T>(
  res: Response,
  events: (signal: AbortSignal) => AsyncIterable<T>,
  logger: Logger,
  what: string,
): Promise<void> {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  const iterator = events(controller.signal)[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await iterator.next();
      if (next.done) break;
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
      }
      if (res.destroyed) break;
      res.write(`${JSON.stringify(next.value)}\n`);
    }
    res.end();
  } catch (error) {
    if (!res.headersSent) throw error;
    logger.error(
      `${what} failed`,
      error instanceof Error ? error.stack : String(error),
    );
    res.end();
  } finally {
    // Closes the LLM stream when the client left mid-answer.
    await iterator.return?.(undefined);
  }
}
