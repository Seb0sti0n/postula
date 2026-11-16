export const CHUNK_CHARS = 1500;
export const MIN_TEXT_CHARS = 200;

export type Chunk = { page: number; ord: number; text: string };

export function chunkPages(pages: string[]): Chunk[] {
  const chunks: Chunk[] = [];
  pages.forEach((raw, i) => {
    let rest = raw.replace(/\s+/g, ' ').trim();
    while (rest) {
      let cut = rest.length;
      if (cut > CHUNK_CHARS) {
        cut = rest.lastIndexOf(' ', CHUNK_CHARS);
        // shortcut: a 1500-char run without spaces is cut hard, fine for real text
        if (cut <= 0) cut = CHUNK_CHARS;
      }
      chunks.push({
        page: i + 1,
        ord: chunks.length,
        text: rest.slice(0, cut),
      });
      rest = rest.slice(cut).trim();
    }
  });
  return chunks;
}
