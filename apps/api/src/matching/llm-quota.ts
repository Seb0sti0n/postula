import { Injectable } from '@nestjs/common';
import { config } from '../config.js';
import { bogotaNowFloating } from '../secop/normalize.js';

/**
 * Caps how many LLM-backed searches one client may start per Bogota calendar day.
 * shortcut: in-memory, resets on restart and is per process; move to Postgres if the API runs more than one instance.
 */
@Injectable()
export class LlmQuota {
  private day = '';
  private readonly taken = new Map<string, number>();

  /** Counts one search for `clientKey`; false when its daily allowance is used up. */
  tryTake(clientKey: string, now: Date): boolean {
    const day = bogotaNowFloating(now).slice(0, 10);
    if (day !== this.day) {
      this.day = day;
      this.taken.clear();
    }
    const used = this.taken.get(clientKey) ?? 0;
    if (used >= config.llmMatchesPerIpPerDay) return false;
    this.taken.set(clientKey, used + 1);
    return true;
  }
}
