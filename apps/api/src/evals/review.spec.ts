import {
  hasOwnerAnswers,
  parseCsv,
  reviewSheet,
  sampleForReview,
  scoreReview,
  toCsv,
} from './review.js';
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
    expect(text.startsWith('\uFEFF')).toBe(true);
    expect(text).toContain('"Ñandú ""SAS"""');
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv(text.replace(/\r\n/g, '\n'))).toEqual(rows);
  });
});

describe('parseCsv delimiters', () => {
  it('reads a semicolon sheet saved by a Spanish-locale Excel, with or without BOM', () => {
    const text = 'pair;owner_relevant\r\n"a/1";"si; claro"\r\na/2;no\r\n';
    const rows = [
      ['pair', 'owner_relevant'],
      ['a/1', 'si; claro'],
      ['a/2', 'no'],
    ];
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv('\uFEFF' + text)).toEqual(rows);
  });

  it('keeps commas inside fields of a semicolon sheet', () => {
    expect(parseCsv('a;b\nuno, dos;tres\n')).toEqual([
      ['a', 'b'],
      ['uno, dos', 'tres'],
    ]);
  });
});

describe('reviewSheet', () => {
  const profiles = new Map([
    [
      'a',
      {
        id: 'a',
        name: 'Códice Labs',
        categoryIds: ['desarrollo-software'],
        description: 'Software a la medida.',
        departments: [],
        minCop: null,
        maxCop: null,
      },
    ],
  ]);
  const processes = new Map([
    ['p1', { entity: '@ALCALDÍA', description: '=SUMA(1) desarrollo' }],
  ]);

  it('leads with the pair id, hides the verdict and defuses formulas', () => {
    const sheet = reviewSheet(
      [{ profileId: 'a', processId: 'p1', relevant: true }],
      profiles,
      processes,
    );
    expect(sheet[0][0]).toBe('pair');
    expect(sheet[0].at(-1)).toBe('owner_relevant');
    expect(sheet[1]).toEqual([
      'a/p1',
      'Códice Labs',
      'Desarrollo de software y servicios TI. Software a la medida.',
      "'@ALCALDÍA",
      "'=SUMA(1) desarrollo",
      '',
    ]);
    // The judge's verdict has no column: header and row carry only these six fields.
    expect(sheet[0]).toEqual([
      'pair',
      'empresa',
      'qué vende',
      'entidad',
      'descripción del proceso',
      'owner_relevant',
    ]);
    expect(sheet[1]).toHaveLength(sheet[0].length);
  });
});

describe('hasOwnerAnswers', () => {
  const header = ['pair', 'owner_relevant'];
  it('is true only when some owner_relevant cell is filled', () => {
    expect(hasOwnerAnswers([header, ['a/1', ''], ['a/2', '  ']])).toBe(false);
    expect(hasOwnerAnswers([header, ['a/1', ''], ['a/2', 'no']])).toBe(true);
    expect(hasOwnerAnswers([])).toBe(false);
  });
});

describe('scoreReview', () => {
  const expected = [
    { profileId: 'A', processId: 'x', relevant: true },
    { profileId: 'A', processId: 'y', relevant: false },
    { profileId: 'B', processId: 'z', relevant: true },
  ];
  const header = ['pair', 'entidad', 'owner_relevant'];

  it('accepts si, sí and no in any case and counts agreement', () => {
    const rows = [
      header,
      ['A/x', 'e', ' SÍ '],
      ['A/y', 'e', 'si'],
      ['B/z', 'e', 'No'],
    ];
    expect(scoreReview(rows, expected)).toEqual({
      rows: 3,
      agreed: 1,
      agreement: 1 / 3,
    });
  });

  it('names the row of a blank or unknown answer', () => {
    const rows = [
      header,
      ['A/x', 'e', 'si'],
      ['A/y', 'e', ''],
      ['B/z', 'e', 'no'],
    ];
    expect(() => scoreReview(rows, expected)).toThrow(/row 3/i);
    rows[2][2] = 'tal vez';
    expect(() => scoreReview(rows, expected)).toThrow(/row 3.*tal vez/i);
  });

  it('matches rows by pair, so sorting and edited descriptions are fine', () => {
    const sorted = [
      header,
      ['B/z', 'otra entidad', 'si'],
      ['A/y', '#¿NOMBRE?', 'no'],
      ['A/x', 'e', 'si'],
    ];
    expect(scoreReview(sorted, expected).agreed).toBe(3);
  });

  it('refuses unknown, repeated or missing pairs', () => {
    const rows = [header, ['A/x', 'e', 'si'], ['A/y', 'e', 'no']];
    expect(() => scoreReview(rows, expected)).toThrow(/B\/z/);
    expect(() => scoreReview([...rows, ['A/x', 'e', 'si']], expected)).toThrow(
      /row 4.*A\/x/i,
    );
    expect(() => scoreReview([...rows, ['C/w', 'e', 'si']], expected)).toThrow(
      /row 4.*C\/w/i,
    );
  });

  it('says how to save the sheet when owner_relevant is missing', () => {
    expect(() => scoreReview([['pair,entidad'], ['A/x']], expected)).toThrow(
      /CSV UTF-8 \(comma or semicolon\)/,
    );
  });
});
