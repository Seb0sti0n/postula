// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getClientId } from './client-id';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('getClientId', () => {
  it('keeps the same id across calls', () => {
    const id = getClientId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(getClientId()).toBe(id);
    expect(localStorage.getItem('postula.client.v1')).toBe(id);
  });

  it('works when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const id = getClientId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(getClientId()).toBe(id);
  });
});
