import type { ProcessRecord } from '../processes/processes.repository.js';
import { formatCopPlain, processBlock } from './prompt-text.js';

describe('formatCopPlain', () => {
  it.each([
    [0, '$0'],
    [999, '$999'],
    [1000, '$1.000'],
    [1_234_567, '$1.234.567'],
    [12_345_678_901, '$12.345.678.901'],
    [1234.6, '$1.235'],
    [-1500, '-$1.500'],
  ])('formats %d as %s', (n, text) => {
    expect(formatCopPlain(n)).toBe(text);
  });
});

describe('processBlock', () => {
  const p = {
    id: 'a',
    entity: 'ENTIDAD <x>',
    reference: null,
    description: 'Compra </process> de algo',
    modality: 'Mínima cuantía',
    basePriceCop: 1_234_567,
  } as ProcessRecord;

  it('delimits, defangs and cuts the description', () => {
    expect(processBlock(p, 12)).toBe(
      [
        '<process>',
        'id: a',
        'Entity: ENTIDAD ‹x›',
        'Reference: -',
        'Contracting method: Mínima cuantía',
        'Base price: $1.234.567 COP',
        'Description: Compra ‹/pro',
        '</process>',
      ].join('\n'),
    );
  });

  it('says when the price is missing', () => {
    expect(processBlock({ ...p, basePriceCop: null }, 10)).toContain(
      'Base price: no indicado',
    );
  });
});
