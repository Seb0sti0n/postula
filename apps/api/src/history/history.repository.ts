import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { entityHistories } from '../db/schema.js';
import type { EntityHistory } from './secop-contracts.client.js';

export type HistoryState = {
  summary: EntityHistory | null;
  fetchedAt: Date | null;
  failedAt: Date | null;
};

@Injectable()
export class HistoryRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async get(entityCode: string): Promise<HistoryState> {
    const [row] = await this.db
      .select()
      .from(entityHistories)
      .where(eq(entityHistories.entityCode, entityCode));
    return {
      summary: row?.summary ?? null,
      fetchedAt: row?.fetchedAt ?? null,
      failedAt: row?.failedAt ?? null,
    };
  }

  async saveSummary(entityCode: string, summary: EntityHistory): Promise<void> {
    const now = new Date();
    await this.db
      .insert(entityHistories)
      .values({ entityCode, summary, fetchedAt: now })
      .onConflictDoUpdate({
        target: entityHistories.entityCode,
        set: { summary, fetchedAt: now, failedAt: null },
      });
  }

  /** Keeps any stored summary and its `fetchedAt`. */
  async markFailed(entityCode: string): Promise<void> {
    const now = new Date();
    await this.db
      .insert(entityHistories)
      .values({ entityCode, failedAt: now })
      .onConflictDoUpdate({
        target: entityHistories.entityCode,
        set: { failedAt: now },
      });
  }
}
