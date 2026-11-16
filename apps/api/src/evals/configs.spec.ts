import type { MatchingService } from '../matching/matching.service.js';
import type { EvalProfile } from './judge.js';
import { rerankConfig } from './configs.js';

const profile = { id: 'p1' } as EvalProfile;
const NOW = new Date('2026-11-30T00:00:00Z');
const fake = (result: unknown) =>
  ({ match: vi.fn(async () => result) }) as unknown as MatchingService;

describe('rerankConfig', () => {
  it('returns the matched ids in order', async () => {
    const matching = fake({
      matches: [{ process: { id: 'b' } }, { process: { id: 'a' } }],
      degraded: false,
    });
    const config = rerankConfig(matching);
    expect(config.name).toBe('hybrid+rerank');
    expect(await config.run(profile, NOW)).toEqual(['b', 'a']);
  });

  it('refuses to score the fallback', async () => {
    const config = rerankConfig(fake({ matches: [], degraded: true }));
    await expect(config.run(profile, NOW)).rejects.toThrow(
      're-rank degraded for profile p1; not scoring the fallback',
    );
  });
});
