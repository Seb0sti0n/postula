import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, lt } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { matchCache } from '../db/schema.js';
import { companyProfileSchema, type CompanyProfile } from './profile.js';

export type CachedMatch = { id: string; reason: string };

/** `day` is the Bogota date, YYYY-MM-DD. Parsing the profile fixes its key order. */
export function matchCacheKey(
  profile: CompanyProfile,
  day: string,
  limit: number,
  expand: boolean,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([companyProfileSchema.parse(profile), day, limit, expand]),
    )
    .digest('hex');
}

@Injectable()
export class MatchCache {
  private readonly logger = new Logger(MatchCache.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /** Never throws: a cache failure is a miss. */
  async get(key: string): Promise<CachedMatch[] | null> {
    try {
      const [row] = await this.db
        .select({ matches: matchCache.matches })
        .from(matchCache)
        .where(eq(matchCache.key, key));
      return row?.matches ?? null;
    } catch (error) {
      this.logger.error('Could not read the match cache', error);
      return null;
    }
  }

  /** Stores the matches and drops rows older than two days. Never throws: the matches were already sent. */
  async put(key: string, matches: CachedMatch[]): Promise<void> {
    try {
      await this.db
        .insert(matchCache)
        .values({ key, matches })
        .onConflictDoUpdate({
          target: matchCache.key,
          set: { matches, createdAt: new Date() },
        });
      await this.db
        .delete(matchCache)
        .where(lt(matchCache.createdAt, new Date(Date.now() - 2 * 86_400_000)));
    } catch (error) {
      this.logger.error('Could not write the match cache', error);
    }
  }
}
