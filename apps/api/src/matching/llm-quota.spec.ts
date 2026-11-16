import { LlmQuota, quotaKey } from './llm-quota.js';

// 2026-11-16 12:00 in Bogota.
const noon = new Date('2026-11-16T17:00:00Z');

describe('LlmQuota', () => {
  const limit = 3;

  it('allows the configured number per day', () => {
    const quota = new LlmQuota(limit);
    for (let i = 0; i < limit; i++) expect(quota.tryTake('a', noon)).toBe(true);
    expect(quota.tryTake('a', noon)).toBe(false);
  });

  it('uses the limit it was built with', () => {
    const quota = new LlmQuota(2);
    expect(quota.tryTake('a', noon)).toBe(true);
    expect(quota.tryTake('a', noon)).toBe(true);
    expect(quota.tryTake('a', noon)).toBe(false);
  });

  it('resets on the next Bogota day', () => {
    const quota = new LlmQuota(limit);
    for (let i = 0; i < limit; i++) quota.tryTake('a', noon);
    // 04:59 UTC is still 23:59 the day before in Bogota; 05:00 UTC is midnight.
    expect(quota.tryTake('a', new Date('2026-11-17T04:59:00Z'))).toBe(false);
    expect(quota.tryTake('a', new Date('2026-11-17T05:00:00Z'))).toBe(true);
  });

  it('keys are independent', () => {
    const quota = new LlmQuota(limit);
    for (let i = 0; i < limit; i++) quota.tryTake('a', noon);
    expect(quota.tryTake('b', noon)).toBe(true);
  });
});

describe('quotaKey', () => {
  it.each([
    ['1.2.3.4', '1.2.3.4'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
    ['2001:db8::1', '2001:db8:0:0'],
    ['2001:0DB8:0:0:0:0:0:1', '2001:db8:0:0'],
    ['::1', '0:0:0:0'],
    ['::ffff:1.2.3.4', '1.2.3.4'],
    [undefined, 'unknown'],
    ['', 'unknown'],
  ])('keys %s as %s', (ip, key) => {
    expect(quotaKey(ip)).toBe(key);
  });
});
