import type { z } from 'zod';

/** Parses `text` read from `file` against `schema`; errors name the file and say what it should be. */
export function parseJsonFile<T>(
  text: string,
  file: string,
  schema: z.ZodType<T>,
  what: string,
): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; fix or regenerate it`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`${file} is not a valid ${what}: ${parsed.error.message}`);
  }
  return parsed.data;
}
