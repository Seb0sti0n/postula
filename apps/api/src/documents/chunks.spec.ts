import { chunkPages } from './chunks.js';

describe('chunkPages', () => {
  it('keeps page numbers', () => {
    expect(chunkPages(['uno  dos\n', 'tres'])).toEqual([
      { page: 1, ord: 0, text: 'uno dos' },
      { page: 2, ord: 1, text: 'tres' },
    ]);
  });

  it('splits a long page at whitespace under 1500 characters', () => {
    const page = Array.from({ length: 600 }, () => 'palabra').join(' ');
    const chunks = chunkPages([page]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(1500);
      expect(c.text.startsWith('palabra')).toBe(true);
      expect(c.text.endsWith('palabra')).toBe(true);
    }
    expect(chunks.map((c) => c.text).join(' ')).toBe(page);
  });

  it('drops empty pages', () => {
    expect(chunkPages(['', '  \n ', 'hola'])).toEqual([
      { page: 3, ord: 0, text: 'hola' },
    ]);
  });
});
