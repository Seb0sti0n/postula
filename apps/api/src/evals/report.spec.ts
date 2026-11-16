import {
  baselineFrom,
  checkGate,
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

describe('checkGate', () => {
  it('passes when equal', () => {
    expect(checkGate(scores, baseline)).toEqual([]);
  });
  it('passes when exactly 0.02 below', () => {
    const s = [{ ...scores[1], precision: 0.58 }];
    expect(checkGate(s, { ...baseline, precision: 0.6 })).toEqual([]);
  });
  it('fails when precision drops by more than 0.02', () => {
    const s = [{ ...scores[1], precision: 0.57 }];
    expect(checkGate(s, baseline)).toHaveLength(1);
  });
  it('fails when recall drops by more than 0.02', () => {
    const s = [{ ...scores[1], recall: 0.67 }];
    expect(checkGate(s, baseline)).toHaveLength(1);
  });
  it('fails when the baseline config was not run', () => {
    expect(checkGate([scores[0]], baseline)).toHaveLength(1);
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
  it('markdown says pooled recall', () => {
    const m = renderMarkdown(scores);
    expect(m).toMatch(/pooled recall/i);
    expect(m).toContain('| hybrid |');
  });
});
