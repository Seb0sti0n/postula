import {
  baselineFrom,
  checkGate,
  parseBaseline,
  parseRunArgs,
  renderMarkdown,
  renderTable,
} from './report.js';

const scores = [
  { name: 'keywords', precision: 0.5, recall: 0.4, unjudged: 0 },
  { name: 'hybrid', precision: 0.6, recall: 0.7, unjudged: 3 },
];
const baseline = {
  config: 'hybrid',
  precision: 0.6,
  recall: 0.7,
  frozenAt: '2026-01-01T00:00:00.000Z',
};

const FROZEN = new Date(baseline.frozenAt);

describe('checkGate', () => {
  it('fails when the baseline was recorded on another snapshot', () => {
    expect(
      checkGate(scores, baseline, new Date('2026-02-01T00:00:00.000Z')),
    ).toEqual([
      'baseline was recorded on another snapshot (2026-01-01T00:00:00.000Z); run --update-baseline',
    ]);
  });
  it('passes when equal', () => {
    expect(checkGate(scores, baseline, FROZEN)).toEqual([]);
  });
  it('passes when exactly 0.02 below', () => {
    const s = [{ ...scores[1], precision: 0.58 }];
    expect(checkGate(s, { ...baseline, precision: 0.6 }, FROZEN)).toEqual([]);
  });
  it('fails when precision drops by more than 0.02', () => {
    const s = [{ ...scores[1], precision: 0.57 }];
    expect(checkGate(s, baseline, FROZEN)).toHaveLength(1);
  });
  it('fails when recall drops by more than 0.02', () => {
    const s = [{ ...scores[1], recall: 0.67 }];
    expect(checkGate(s, baseline, FROZEN)).toHaveLength(1);
  });
  it('fails when the baseline config was not run', () => {
    expect(checkGate([scores[0]], baseline, FROZEN)).toHaveLength(1);
  });
});

describe('gate with bad inputs', () => {
  it('fails when the score has no recall', () => {
    const s = [{ ...scores[1], recall: null }];
    expect(checkGate(s, baseline, FROZEN)[0]).toMatch(/recall/);
  });
  it('refuses to baseline a null recall', () => {
    expect(() =>
      baselineFrom({ ...scores[1], recall: null }, new Date(baseline.frozenAt)),
    ).toThrow(/recall/);
  });
  it('renders null recall as a dash', () => {
    const s = [{ ...scores[1], recall: null }];
    expect(renderTable(s)).toContain('—');
    expect(renderMarkdown(s)).toContain('| — |');
  });
});

describe('parseBaseline', () => {
  it('accepts a valid baseline', () => {
    expect(parseBaseline(JSON.stringify(baseline), 'baseline.json')).toEqual(
      baseline,
    );
  });
  it.each([
    ['malformed JSON', '{nope'],
    ['a missing field', JSON.stringify({ ...baseline, recall: undefined })],
    ['a string number', JSON.stringify({ ...baseline, recall: '0.7' })],
    ['a value above 1', JSON.stringify({ ...baseline, precision: 1.5 })],
  ])('throws naming the file for %s', (_, text) => {
    expect(() => parseBaseline(text, 'baseline.json')).toThrow(
      /baseline\.json/,
    );
  });
});

describe('baselineFrom', () => {
  it('builds baseline from a score', () => {
    expect(baselineFrom(scores[1], new Date(baseline.frozenAt))).toEqual(
      baseline,
    );
  });
});

describe('parseRunArgs', () => {
  const names = ['keywords', 'embeddings', 'hybrid'];
  it('parses flags', () => {
    expect(
      parseRunArgs(
        ['--record', '--markdown', '--update-baseline=hybrid'],
        names,
      ),
    ).toEqual({ record: true, markdown: true, updateBaseline: 'hybrid' });
  });
  it('defaults to nothing', () => {
    expect(parseRunArgs([], names)).toEqual({
      record: false,
      markdown: false,
      updateBaseline: undefined,
    });
  });
  it('rejects an unknown config', () => {
    expect(() => parseRunArgs(['--update-baseline=nope'], names)).toThrow(
      /nope/,
    );
  });
});

describe('rendering', () => {
  it('table says pooled recall and lists configs', () => {
    const t = renderTable(scores);
    expect(t).toMatch(/pooled recall/i);
    expect(t).toContain('keywords');
    expect(t).toContain('0.600');
  });
  it('sizes the config column to the longest name', () => {
    const long = [{ ...scores[0], name: 'hybrid+expand+rerank' }, scores[1]];
    const lines = renderTable(long).split('\n');
    // Every row's precision starts in the same column, after a gap.
    const at = lines[0].indexOf('precision@');
    expect(at).toBeGreaterThan('hybrid+expand+rerank'.length);
    expect(lines[1].slice(0, at).trimEnd()).toBe('hybrid+expand+rerank');
    expect(lines[1].slice(at, at + 5)).toBe('0.500');
    expect(lines[2].slice(at, at + 5)).toBe('0.600');
  });
  it('markdown says pooled recall', () => {
    const m = renderMarkdown(scores);
    expect(m).toMatch(/pooled recall/i);
    expect(m).toContain('| hybrid |');
  });
});
