import { CATEGORIES } from '../categories/categories.js';
import { companyProfileSchema } from '../matching/profile.js';
import { loadProfiles } from './judge.js';

const profiles = loadProfiles();

describe('profiles.json', () => {
  it('has 30 profiles with unique ids that pass companyProfileSchema', () => {
    expect(profiles).toHaveLength(30);
    expect(new Set(profiles.map((p) => p.id)).size).toBe(30);
    for (const { id, name, ...profile } of profiles) {
      expect(id).toMatch(/^[a-z0-9-]+$/);
      expect(name.trim()).not.toBe('');
      expect(companyProfileSchema.safeParse(profile).success, id).toBe(true);
    }
  });

  it('uses every category at least once', () => {
    const used = new Set(profiles.flatMap((p) => p.categoryIds));
    expect(CATEGORIES.filter((c) => !used.has(c.id)).map((c) => c.id)).toEqual(
      [],
    );
  });

  it('sets no departments or budget', () => {
    for (const p of profiles) {
      expect(p.departments, p.id).toEqual([]);
      expect([p.minCop, p.maxCop], p.id).toEqual([null, null]);
    }
  });
});
