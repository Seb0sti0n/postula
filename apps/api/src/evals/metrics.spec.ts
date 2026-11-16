import { precisionAtK, recallAtK, unjudgedAtK } from './metrics.js';

describe('metrics', () => {
  it('precision is relevant over the ids returned', () => {
    expect(precisionAtK(['a', 'b', 'c'], new Set(['a', 'c']))).toBe(2 / 3);
  });
  it('precision of [] is 0', () => {
    expect(precisionAtK([], new Set(['a']))).toBe(0);
  });
  it('precision looks only at the first k', () => {
    const ranked = Array.from({ length: 20 }, (_, i) => `p${i + 1}`);
    expect(precisionAtK(ranked, new Set(['p16']))).toBe(0);
  });
  it('recall is relevant found over relevant total', () => {
    expect(recallAtK(['a', 'b'], new Set(['a', 'z']))).toBe(0.5);
  });
  it('recall is null when nothing is relevant', () => {
    expect(recallAtK(['a'], new Set())).toBeNull();
  });
  it('unjudgedAtK counts ids without a label', () => {
    expect(unjudgedAtK(['a', 'b', 'c'], new Set(['a']))).toBe(2);
  });
});
