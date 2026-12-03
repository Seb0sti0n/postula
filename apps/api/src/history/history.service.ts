import { Inject, Injectable, Logger } from '@nestjs/common';
import { HISTORY_QUOTA, LlmQuota } from '../matching/llm-quota.js';
import { REFRESH_AFTER_MS, RETRY_AFTER_FAILURE_MS } from '../refresh-policy.js';
import { HistoryRepository } from './history.repository.js';
import {
  SecopContractsClient,
  type EntityHistory,
} from './secop-contracts.client.js';

@Injectable()
export class EntityHistoryService {
  private readonly logger = new Logger(EntityHistoryService.name);
  private readonly running = new Map<string, Promise<EntityHistory | null>>();

  constructor(
    private readonly repo: HistoryRepository,
    private readonly client: SecopContractsClient,
    @Inject(HISTORY_QUOTA) private readonly quota: LlmQuota,
  ) {}

  /** Null means "could not check and nothing cached". Only the caller that starts a lookup is charged. */
  lookup(entityCode: string, ipKey: string): Promise<EntityHistory | null> {
    const running = this.running.get(entityCode);
    if (running) return running;
    const run = this.refresh(entityCode, ipKey).finally(() =>
      this.running.delete(entityCode),
    );
    this.running.set(entityCode, run);
    return run;
  }

  private async refresh(
    entityCode: string,
    ipKey: string,
  ): Promise<EntityHistory | null> {
    const { summary, fetchedAt, failedAt } = await this.repo.get(entityCode);
    const now = new Date();
    if (fetchedAt && now.getTime() - fetchedAt.getTime() < REFRESH_AFTER_MS)
      return summary;
    if (failedAt && now.getTime() - failedAt.getTime() < RETRY_AFTER_FAILURE_MS)
      return summary;
    if (!this.quota.tryTake(ipKey, now)) return summary;
    let fresh: EntityHistory;
    try {
      fresh = await this.client.summary(entityCode, now);
    } catch (error) {
      this.logger.warn(
        `Could not read the history of entity ${entityCode}: ${String(error)}`,
      );
      await this.repo.markFailed(entityCode);
      return summary;
    }
    await this.repo.saveSummary(entityCode, fresh);
    return fresh;
  }
}
