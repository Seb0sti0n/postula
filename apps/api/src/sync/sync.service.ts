import { Injectable } from '@nestjs/common';
import { ProcessesRepository } from '../processes/processes.repository.js';
import { normalizeProcess, type ProcessRow } from '../secop/normalize.js';
import { SecopClient } from '../secop/secop.client.js';

export type SyncReport = {
  /** Raw rows received from SECOP. */
  fetched: number;
  /** Distinct processes written. */
  stored: number;
  /** Rows dropped because a required field was missing. */
  skipped: number;
  /** Processes marked closed because SECOP no longer lists them as biddable. */
  closed: number;
  startedAt: Date;
  finishedAt: Date;
};

const UPSERT_BATCH_SIZE = 500;

@Injectable()
export class SyncService {
  constructor(
    private readonly secop: SecopClient,
    private readonly repository: ProcessesRepository,
  ) {}

  /**
   * Mirrors the processes that are open for bids at `now` into the database.
   * Everything is fetched before anything is written, so a run that fails
   * part-way, or finds the source empty, closes nothing.
   */
  async runSync(now: Date = new Date()): Promise<SyncReport> {
    const byId = new Map<string, ProcessRow>();
    let fetched = 0;
    let skipped = 0;
    for await (const page of this.secop.fetchBiddable(now)) {
      for (const raw of page) {
        fetched++;
        const row = normalizeProcess(raw);
        // SECOP repeats rows; the last one with a given id wins.
        if (row) byId.set(row.id, row);
        else skipped++;
      }
    }

    // The source dataset has been seen truncated (2026-11-15). An empty result
    // means the source is broken, not that Colombia stopped buying.
    if (byId.size === 0) {
      throw new Error(
        `SECOP returned no biddable processes (${fetched} rows fetched, ${skipped} skipped); nothing was changed`,
      );
    }

    const rows = [...byId.values()];
    for (let i = 0; i < rows.length; i += UPSERT_BATCH_SIZE) {
      await this.repository.upsertMany(
        rows.slice(i, i + UPSERT_BATCH_SIZE),
        now,
      );
    }
    const closed = await this.repository.closeNotSeenSince(now);

    return {
      fetched,
      stored: rows.length,
      skipped,
      closed,
      startedAt: now,
      finishedAt: new Date(),
    };
  }
}
