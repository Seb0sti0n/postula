import { parseCsv, sampleForReview, scoreReview, toCsv } from './review.js';
import type { Qrels } from './judge.js';

const qrelsOf = (relevant: number, notRelevant: number): Qrels => {
  const labels: Qrels[string] = {};
  for (let i = 0; i < relevant; i++)
    labels[`r${i}`] = { relevant: true, rationale: '' };
  for (let i = 0; i < notRelevant; i++)
    labels[`n${i}`] = { relevant: false, rationale: '' };
  return { a: labels };
};

describe('sampleForReview', () => {
  it('picks 20 relevant and 20 not, shuffled, the same every time', () => {
    const qrels = qrelsOf(50, 60);
    const { pairs, short } = sampleForReview(['a'], qrels);
    expect(pairs).toHaveLength(40);
    expect(pairs.filter((p) => p.relevant)).toHaveLength(20);
    expect(short).toEqual([]);
    expect(new Set(pairs.map((p) => p.processId)).size).toBe(40);
    // Shuffled: not all relevant ones first.
    expect(pairs.slice(0, 20).every((p) => p.relevant)).toBe(false);
    expect(sampleForReview(['a'], qrels)).toEqual({ pairs, short });
  });

  it('takes all of a kind when fewer than 20 exist and says so', () => {
    const { pairs, short } = sampleForReview(['a'], qrelsOf(5, 30));
    expect(pairs.filter((p) => p.relevant)).toHaveLength(5);
    expect(pairs.filter((p) => !p.relevant)).toHaveLength(20);
    expect(short).toEqual(['only 5 judged relevant']);
  });
});

describe('csv', () => {
  it('round-trips quotes, commas, newlines and accents', () => {
    const rows = [
      ['nombre', 'descripción'],
      ['Ñandú "SAS"', 'uno, dos\ntres'],
      ['', ''],
    ];
    const text = toCsv(rows);
    expect(text.startsWith('﻿')).toBe(true);
    expect(text).toContain('"Ñandú ""SAS"""');
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv(text.replace(/\r\n/g, '\n'))).toEqual(rows);
  });
});

describe('scoreReview', () => {
  const expected = [
    { relevant: true, key: ['A', 'x'] },
    { relevant: false, key: ['A', 'y'] },
    { relevant: true, key: ['B', 'z'] },
  ];
  const header = ['profile', 'entity', 'owner_relevant'];

  it('accepts si, sí and no in any case and counts agreement', () => {
    const rows = [
      header,
      ['A', 'x', ' SÍ '],
      ['A', 'y', 'si'],
      ['B', 'z', 'No'],
    ];
    expect(scoreReview(rows, expected)).toEqual({
      rows: 3,
      agreed: 1,
      agreement: 1 / 3,
    });
  });

  it('names the row of a blank or unknown answer', () => {
    const rows = [header, ['A', 'x', 'si'], ['A', 'y', ''], ['B', 'z', 'no']];
    expect(() => scoreReview(rows, expected)).toThrow(/row 3/i);
    rows[2][2] = 'tal vez';
    expect(() => scoreReview(rows, expected)).toThrow(/row 3.*tal vez/i);
  });

  it('refuses a sheet whose rows were reordered or removed', () => {
    const swapped = [
      header,
      ['A', 'y', 'si'],
      ['A', 'x', 'no'],
      ['B', 'z', 'si'],
    ];
    expect(() => scoreReview(swapped, expected)).toThrow(/row 2/i);
    expect(() => scoreReview(swapped.slice(0, 2), expected)).toThrow(/3 rows/);
  });
});
