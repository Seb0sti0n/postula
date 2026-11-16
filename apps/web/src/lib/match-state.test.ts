import type { ProcessView } from './api-types';
import {
  failMatch,
  initialMatchState,
  MAX_SHOWN,
  reduceMatch,
  type MatchState,
} from './match-state';

const proc = (id: string): ProcessView => ({
  id,
  entity: 'E',
  reference: null,
  description: 'd',
  department: null,
  city: null,
  modality: null,
  basePriceCop: null,
  offerDeadline: '2026-12-01T00:00:00.000Z',
  secopUrl: null,
});

const ranking = (n: number): MatchState =>
  reduceMatch(initialMatchState, {
    type: 'candidates',
    processes: Array.from({ length: n }, (_, i) => proc(`p${i}`)),
  });

describe('reduceMatch', () => {
  it('candidates move to ranking', () => {
    const s = ranking(3);
    expect(s.status).toBe('ranking');
    expect(s.candidates).toHaveLength(3);
    expect(s.shown).toEqual([]);
  });

  it('matches append in arrival order with their reasons', () => {
    let s = ranking(3);
    s = reduceMatch(s, { type: 'match', id: 'p2', reason: 'r2' });
    s = reduceMatch(s, { type: 'match', id: 'p0', reason: 'r0' });
    expect(s.shown.map((m) => [m.process.id, m.reason])).toEqual([
      ['p2', 'r2'],
      ['p0', 'r0'],
    ]);
  });

  it('a repeated match id is shown once', () => {
    const match = { type: 'match', id: 'p0', reason: 'r' } as const;
    const state = reduceMatch(reduceMatch(ranking(3), match), match);
    expect(state.shown).toHaveLength(1);
  });

  it('a match for an unknown id is ignored', () => {
    const s = reduceMatch(ranking(2), { type: 'match', id: 'zz', reason: 'r' });
    expect(s.shown).toEqual([]);
  });

  it('degraded done fills from retrieval order without reasons up to 15', () => {
    const s = reduceMatch(ranking(20), {
      type: 'done',
      degraded: true,
      cause: 'no-llm',
    });
    expect(MAX_SHOWN).toBe(15);
    expect(s.status).toBe('done');
    expect(s.degraded).toBe('no-llm');
    expect(s.shown).toHaveLength(15);
    expect(s.shown.map((m) => m.process.id)).toEqual(
      Array.from({ length: 15 }, (_, i) => `p${i}`),
    );
    expect(s.shown.every((m) => m.reason === null)).toBe(true);
  });

  it('degraded done after two matches keeps them first', () => {
    let s = ranking(20);
    s = reduceMatch(s, { type: 'match', id: 'p5', reason: 'a' });
    s = reduceMatch(s, { type: 'match', id: 'p1', reason: 'b' });
    s = reduceMatch(s, { type: 'done', degraded: true, cause: 'error' });
    const ids = s.shown.map((m) => m.process.id);
    expect(ids.slice(0, 4)).toEqual(['p5', 'p1', 'p0', 'p2']);
    expect(ids).toHaveLength(15);
    expect(new Set(ids).size).toBe(15);
    expect(s.shown[0].reason).toBe('a');
    expect(s.shown[2].reason).toBeNull();
  });

  it('a non-degraded done leaves shown unchanged', () => {
    let s = ranking(3);
    s = reduceMatch(s, { type: 'match', id: 'p1', reason: 'a' });
    s = reduceMatch(s, { type: 'done', degraded: false });
    expect(s.status).toBe('done');
    expect(s.degraded).toBeNull();
    expect(s.shown).toHaveLength(1);
  });
});

describe('failMatch', () => {
  it('failMatch with no candidates is an error', () => {
    expect(failMatch(initialMatchState).status).toBe('error');
  });

  it('failMatch with candidates fills like a degraded done', () => {
    const s = failMatch(ranking(3));
    expect(s.status).toBe('done');
    expect(s.degraded).toBe('error');
    expect(s.shown).toHaveLength(3);
  });
});
