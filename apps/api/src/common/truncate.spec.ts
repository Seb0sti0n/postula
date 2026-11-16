import { truncate } from './truncate.js';

describe('truncate', () => {
  it('keeps short text', () => {
    expect(truncate('abc', 3)).toBe('abc');
  });
  it('cuts long text and says so', () => {
    expect(truncate('a'.repeat(2001), 2000)).toBe(
      'a'.repeat(2000) + '…(truncated)',
    );
  });
});
