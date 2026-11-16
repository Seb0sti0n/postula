import { Inject, Injectable } from '@nestjs/common';
import { and, eq, lt, lte, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import type { ProcessRow } from '../secop/normalize.js';

/** Columns a re-sync overwrites. first_seen_at, embedding and embedded_hash are left alone. */
const SYNCED_COLUMNS = [
  'portfolioId',
  'contentKey',
  'entity',
  'department',
  'city',
  'reference',
  'description',
  'modality',
  'basePriceCop',
  'offerDeadline',
  'secopUrl',
  'unspscCode',
  'isOpen',
  'lastSeenAt',
] as const;

@Injectable()
export class ProcessesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Inserts new processes and refreshes known ones, marking them all open and seen at `seenAt`. */
  async upsertMany(rows: ProcessRow[], seenAt: Date): Promise<void> {
    if (rows.length === 0) return;
    await this.db
      .insert(processes)
      .values(
        rows.map((row) => ({
          ...row,
          isOpen: true,
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
        })),
      )
      .onConflictDoUpdate({
        target: processes.id,
        set: Object.fromEntries(
          SYNCED_COLUMNS.map((column) => [
            column,
            sql.raw(`excluded."${processes[column].name}"`),
          ]),
        ),
      });
  }

  countOpen(): Promise<number> {
    return this.db.$count(processes, eq(processes.isOpen, true));
  }

  /**
   * Closes open processes the sync has not seen since `seenAt`; returns how many.
   * With `onlyExpired`, closes just those whose offer deadline has also passed.
   */
  async closeNotSeenSince(seenAt: Date, onlyExpired = false): Promise<number> {
    const closed = await this.db
      .update(processes)
      .set({ isOpen: false })
      .where(
        and(
          eq(processes.isOpen, true),
          lt(processes.lastSeenAt, seenAt),
          onlyExpired ? lte(processes.offerDeadline, seenAt) : undefined,
        ),
      )
      .returning({ id: processes.id });
    return closed.length;
  }
}
