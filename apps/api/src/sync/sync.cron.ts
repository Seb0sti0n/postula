import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { config } from '../config.js';
import {
  EmbedPendingService,
  type EmbedReport,
} from '../embeddings/embed-pending.service.js';
import { SyncService, type SyncReport } from './sync.service.js';

export type SyncJobReport = { sync: SyncReport; embeddings: EmbedReport };

/** The daily job: mirror SECOP, then embed what is new. Also what `pnpm sync` runs. */
@Injectable()
export class SyncJob {
  private readonly logger = new Logger(SyncJob.name);
  private running = false;

  constructor(
    private readonly sync: SyncService,
    private readonly embeddings: EmbedPendingService,
  ) {}

  /** Scheduled entry point. Never throws: a failed run is logged and the next one retries. */
  @Cron(config.syncCron, { timeZone: 'America/Bogota' })
  async handle(): Promise<void> {
    try {
      await this.runOnce();
    } catch (error) {
      this.logger.error(
        `Sync failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Runs the sync and then the embeddings, and logs both reports as one JSON
   * line. Returns null when another run is in progress. Throws when the sync fails.
   */
  async runOnce(): Promise<SyncJobReport | null> {
    if (this.running) {
      this.logger.warn('Sync skipped: a run is already in progress');
      return null;
    }
    this.running = true;
    try {
      const report = {
        sync: await this.sync.runSync(),
        embeddings: await this.embeddings.run(),
      };
      this.logger.log(JSON.stringify(report));
      return report;
    } finally {
      this.running = false;
    }
  }
}
