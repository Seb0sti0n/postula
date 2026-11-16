import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { z } from 'zod';

/** Writes via a uniquely named temp file, so readers never see a partial file. */
export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/**
 * Reads a recorded file: null when it does not exist; throws when it is not
 * valid JSON or does not fit `schema`. Other I/O errors propagate.
 */
export function readRecorded<S extends z.ZodType>(
  file: string,
  schema: S,
): z.infer<S> | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Recorded file ${file} is not valid JSON; delete it`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `Recorded file ${file} does not have the expected shape; delete it`,
    );
  }
  return parsed.data;
}
