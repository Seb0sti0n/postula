import type { MatchingService } from '../matching/matching.service.js';
import type { EvalProfile } from './judge.js';
import {
  expandRerankConfig,
  rerankConfig,
  retrievalConfig,
} from './configs.js';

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

describe('expandRerankConfig', () => {
  const ok = {
    matches: [{ process: { id: 'a' } }],
    degraded: false,
    expanded: true,
  };

  it('asks for expansion and returns the matched ids', async () => {
    const match = vi.fn(async () => ok);
    const config = expandRerankConfig({ match } as unknown as MatchingService);
    expect(config.name).toBe('hybrid+expand+rerank');
    expect(await config.run(profile, NOW)).toEqual(['a']);
    expect(match).toHaveBeenCalledWith(
      profile,
      expect.objectContaining({ expand: true }),
    );
  });

  it('refuses to score a failed expansion', async () => {
    const config = expandRerankConfig(fake({ ...ok, expanded: false }));
    await expect(config.run(profile, NOW)).rejects.toThrow(
      'expansion failed for profile p1; not scoring it as hybrid+rerank',
    );
  });

  it('refuses to score the fallback', async () => {
    const config = expandRerankConfig(fake({ ...ok, degraded: true }));
    await expect(config.run(profile, NOW)).rejects.toThrow(
      're-rank degraded for profile p1',
    );
  });
});

describe('retrievalConfig', () => {
  it('ranks the 50 candidates the product fuses, then serves the first K in order', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `p${i}`);
    const retrieve = vi.fn(async () => ids.map((id) => ({ id })));
    const config = retrievalConfig(
      { retrieve } as unknown as MatchingService,
      'keywords',
    );
    expect(config.name).toBe('keywords');
    expect(await config.run(profile, NOW)).toEqual(ids.slice(0, 15));
    expect(retrieve).toHaveBeenCalledWith(profile, {
      now: NOW,
      mode: 'keywords',
      limit: 50,
    });
  });
});
