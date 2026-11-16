import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
import { matchCache } from '../db/schema.js';
import { MatchCache, matchCacheKey } from './match-cache.js';
import type { CompanyProfile } from './profile.js';

const profile: CompanyProfile = {
  categoryIds: ['desarrollo-software'],
  description: 'x',
  departments: [],
  minCop: null,
  maxCop: null,
};

describe('MatchCache', () => {
  let db: Db;
  let cache: MatchCache;
  beforeAll(async () => {
    db = await openTestDb();
    cache = new MatchCache(db);
  });
  afterAll(() => db.$client.end());
  beforeEach(() => db.delete(matchCache));

  it('round-trips matches', async () => {
    expect(await cache.get('k')).toBeNull();
    await cache.put('k', [{ id: 'a', reason: 'r' }]);
    expect(await cache.get('k')).toEqual([{ id: 'a', reason: 'r' }]);
    await cache.put('k', [{ id: 'b', reason: 's' }]);
    expect(await cache.get('k')).toEqual([{ id: 'b', reason: 's' }]);
  });

  it('the key changes with the day, limit and expand flag', () => {
    const base = matchCacheKey(profile, '2026-11-16', 15, false);
    expect(matchCacheKey(profile, '2026-11-16', 15, false)).toBe(base);
    expect(matchCacheKey(profile, '2026-11-17', 15, false)).not.toBe(base);
    expect(matchCacheKey(profile, '2026-11-16', 10, false)).not.toBe(base);
    expect(matchCacheKey(profile, '2026-11-16', 15, true)).not.toBe(base);
  });

  it('put deletes rows older than two days', async () => {
    await cache.put('old', []);
    await db
      .update(matchCache)
      .set({ createdAt: new Date(Date.now() - 3 * 86_400_000) })
      .where(eq(matchCache.key, 'old'));
    await cache.put('new', []);
    expect(await cache.get('old')).toBeNull();
    expect(await cache.get('new')).toEqual([]);
  });

  it('a broken database is a miss on read and is ignored on write', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const boom = () => {
      throw new Error('db down');
    };
    const broken = new MatchCache({
      select: boom,
      insert: boom,
    } as unknown as Db);
    await expect(broken.get('k')).resolves.toBeNull();
    await expect(broken.put('k', [])).resolves.toBeUndefined();
  });
});
