import { extractText, getDocumentProxy } from 'unpdf';

export const MAX_PAGES = 400;

export class NotAPdfError extends Error {
  constructor() {
    super('The file is not a PDF');
  }
}

const MAGIC = new TextEncoder().encode('%PDF-');

/** One string per page, at most MAX_PAGES. Checks the magic bytes: SECOP can answer 200 with an HTML page. */
export async function readPdfPages(bytes: Uint8Array): Promise<string[]> {
  if (!MAGIC.every((b, i) => bytes[i] === b)) throw new NotAPdfError();
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  return text.slice(0, MAX_PAGES);
}
