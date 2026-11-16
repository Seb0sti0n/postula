import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import { EMBEDDER, embedText, type Embedder } from './embedder.js';

export type EmbedReport = {
  /** Rows embedded in this run. */
  embedded: number;
  /** Rows still waiting, because the embedder failed part-way. */
  pending: number;
};

@Injectable()
export class EmbedPendingService {
  private readonly logger = new Logger(EmbedPendingService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(EMBEDDER) private readonly embedder: Embedder,
  ) {}

  /**
   * Embeds every open process whose description is new or has changed since it
   * was last embedded. Each batch is saved as it completes. A failure (Ollama
   * down, a bad response) stops the run without throwing; the rest stays
   * pending for the next run.
   */
  async run(batchSize = 64): Promise<EmbedReport> {
    const open = await this.db
      .select({
        id: processes.id,
        description: processes.description,
        embeddedHash: processes.embeddedHash,
      })
      .from(processes)
      .where(eq(processes.isOpen, true))
      .orderBy(asc(processes.id));

    // The hash is compared here, not in SQL, so one definition of embedText decides what is stale.
    const pending = open
      .map((row) => {
        const text = embedText(row.description);
        const hash = createHash('sha1').update(text).digest('hex');
        return { id: row.id, text, hash, stale: hash !== row.embeddedHash };
      })
      .filter((row) => row.stale);

    let embedded = 0;
    try {
      for (let i = 0; i < pending.length; i += batchSize) {
        const batch = pending.slice(i, i + batchSize);
        const vectors = await this.embedder.embed(batch.map((row) => row.text));
        await this.db.transaction(async (tx) => {
          for (const [index, row] of batch.entries()) {
            await tx
              .update(processes)
              .set({ embedding: vectors[index], embeddedHash: row.hash })
              .where(eq(processes.id, row.id));
          }
        });
        embedded += batch.length;
      }
    } catch (error) {
      this.logger.error(
        `Embedding stopped after ${embedded} of ${pending.length} rows: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return { embedded, pending: pending.length - embedded };
  }
}
