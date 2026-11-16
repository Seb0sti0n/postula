import { readFileSync } from 'node:fs';
import { NotAPdfError, readPdfPages } from './pdf-text.js';

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url)),
  );

describe('readPdfPages', () => {
  it('reads text per page', async () => {
    const pages = await readPdfPages(fixture('two-pages.pdf'));
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain('Experiencia mínima');
    expect(pages[1]).toContain('Presupuesto oficial');
  });

  it('rejects bytes that are not a PDF', async () => {
    await expect(
      readPdfPages(new TextEncoder().encode('<html>login</html>')),
    ).rejects.toThrow(NotAPdfError);
  });
});
