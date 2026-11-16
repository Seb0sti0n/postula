import type { EvalProfile, Qrels } from './judge.js';
import type { EvalConfig } from './metrics.js';
import { runEval } from './runner.js';

const profile = (id: string) => ({ id }) as EvalProfile;
const label = (relevant: boolean) => ({ relevant, rationale: '' });
const fake = (
  ids: Record<string, string[]>,
  seen: Date[] = [],
): EvalConfig => ({
  name: 'fake',
  async run(p, now) {
    seen.push(now);
    return ids[p.id];
  },
});

describe('runEval', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const qrels: Qrels = {
    p1: { a: label(true), b: label(false) },
    p2: { c: label(true), d: label(true) },
    p3: {},
  };
  const ids = { p1: ['a', 'b'], p2: ['c', 'x'], p3: ['y'] };
  const profiles = ['p1', 'p2', 'p3'].map(profile);

  it('macro-averages precision over profiles', async () => {
    const [s] = await runEval([fake(ids)], profiles, qrels, now);
    expect(s.precision).toBeCloseTo((0.5 + 0.5 + 0) / 3);
  });
  it('skips null recall in the average', async () => {
    const [s] = await runEval([fake(ids)], profiles, qrels, now);
    expect(s.recall).toBeCloseTo((0.5 + 1) / 2);
  });
  it('runs every query at the snapshot time', async () => {
    const seen: Date[] = [];
    await runEval([fake(ids, seen)], profiles, qrels, now);
    expect(seen).toEqual([now, now, now]);
  });
  it('sums unjudged across profiles', async () => {
    const [s] = await runEval([fake(ids)], profiles, qrels, now);
    expect(s.unjudged).toBe(0 + 1 + 1);
  });
  it('ignores duplicate ids', async () => {
    const [s] = await runEval(
      [fake({ p1: ['a', 'a', 'a'], p2: ['c', 'c'], p3: [] })],
      profiles,
      qrels,
      now,
    );
    expect(s.precision).toBeCloseTo((1 + 1 + 0) / 3);
    expect(s.recall).toBeCloseTo((1 + 0.5) / 2);
  });
  it('reports null recall when no profile has relevant processes', async () => {
    const [s] = await runEval([fake(ids)], [profile('p3')], qrels, now);
    expect(s.recall).toBeNull();
  });
});
