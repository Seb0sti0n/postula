import { bogotaNowFloating } from '../secop/normalize.js';

/** Injection tokens: one LlmQuota per purpose, each with its own daily limit. */
export const MATCH_QUOTA = Symbol('MATCH_QUOTA');
export const CHAT_QUOTA = Symbol('CHAT_QUOTA');
export const UPLOAD_QUOTA = Symbol('UPLOAD_QUOTA');
export const LISTING_QUOTA = Symbol('LISTING_QUOTA');
export const HISTORY_QUOTA = Symbol('HISTORY_QUOTA');
export const MAX_UPLOADS_PER_DAY = 10;
export const MAX_LISTINGS_PER_DAY = 50;
export const MAX_HISTORY_LOOKUPS_PER_DAY = 50;

/** IPv4 as is, IPv6 by its /64 (the first four groups), a missing address as one shared key. */
export function quotaKey(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
}

/**
 * Caps how many LLM-backed requests (searches, chat messages) one client may start per Bogota calendar day.
 * shortcut: in-memory, resets on restart and is per process; move to Postgres if the API runs more than one instance.
 */
export class LlmQuota {
  constructor(private readonly limit: number) {}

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
    if (used >= this.limit) return false;
    this.taken.set(clientKey, used + 1);
    return true;
  }
}
