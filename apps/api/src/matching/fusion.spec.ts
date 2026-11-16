import { fuse } from './fusion.js';

const hit = (id: string, contentKey = `k-${id}`) => ({
  id,
  contentKey,
  score: 0,
});

describe('fuse', () => {
  it('an id in both lists outranks ids in one', () => {
    const out = fuse(
      [
        [hit('a'), hit('b')],
        [hit('c'), hit('b')],
      ],
      10,
    );
    expect(out.map((h) => h.id)).toEqual(['b', 'a', 'c']);
  });

  it('collapses hits that share a contentKey, keeping the better-ranked id', () => {
    const out = fuse(
      [[hit('a', 'same'), hit('b', 'same')], [hit('c', 'same')]],
      10,
    );
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('a');
  });

  it('keeps the better-ranked id even when it is in a later list', () => {
    const out = fuse(
      [
        [hit('x'), hit('y'), hit('z'), hit('w'), hit('a', 'K')],
        [hit('b', 'K')],
      ],
      10,
    );
    expect(out.find((h) => h.contentKey === 'K')?.id).toBe('b');
  });

  it('on equal best rank keeps the earlier list id', () => {
    const out = fuse([[hit('a', 'K')], [hit('b', 'K')]], 10);
    expect(out[0].id).toBe('a');
  });

  it('respects the limit', () => {
    expect(fuse([[hit('a'), hit('b'), hit('c')]], 2)).toHaveLength(2);
  });

  it('returns [] for empty lists', () => {
    expect(fuse([[], []], 5)).toEqual([]);
    expect(fuse([], 5)).toEqual([]);
  });
});
