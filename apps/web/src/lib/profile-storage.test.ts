// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadProfile, saveProfile } from './profile-storage';

const profile = {
  categoryIds: ['a', 'b'],
  description: 'aseo',
  departments: ['Meta'],
  minCop: null,
  maxCop: 50_000_000,
};
const cats = new Set(['a', 'b']);
const deps = new Set(['Meta']);

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('profile storage', () => {
  it('round-trips a profile', () => {
    saveProfile(profile);
    expect(loadProfile(cats, deps)).toEqual(profile);
  });

  it('drops a removed category', () => {
    saveProfile(profile);
    expect(loadProfile(new Set(['a']), new Set())?.categoryIds).toEqual(['a']);
    expect(loadProfile(new Set(['a']), new Set())?.departments).toEqual([]);
  });

  it('returns null for corrupted JSON', () => {
    localStorage.setItem('postula.profile.v1', '{nope');
    expect(loadProfile(cats, deps)).toBeNull();
    localStorage.setItem('postula.profile.v1', '{"categoryIds":"x"}');
    expect(loadProfile(cats, deps)).toBeNull();
  });

  it('returns null when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(loadProfile(cats, deps)).toBeNull();
    expect(() => saveProfile(profile)).not.toThrow();
  });
});
