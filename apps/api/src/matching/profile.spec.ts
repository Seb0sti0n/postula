import { CATEGORIES } from '../categories/categories.js';
import { companyProfileSchema } from './profile.js';

const [a, b, c, d] = CATEGORIES.map((x) => x.id);
const base = {
  categoryIds: [a],
  description: '',
  departments: [],
  minCop: null,
  maxCop: null,
};

describe('companyProfileSchema', () => {
  it('accepts a minimal profile', () => {
    expect(companyProfileSchema.safeParse(base).success).toBe(true);
  });

  it('rejects no categories, four categories, a repeated or unknown category', () => {
    for (const categoryIds of [[], [a, b, c, d], [a, a], ['no-existe']]) {
      expect(
        companyProfileSchema.safeParse({ ...base, categoryIds }).success,
      ).toBe(false);
    }
  });

  it('rejects minCop above maxCop', () => {
    const bad = { ...base, minCop: 10, maxCop: 5 };
    expect(companyProfileSchema.safeParse(bad).success).toBe(false);
    expect(
      companyProfileSchema.safeParse({ ...base, minCop: 5, maxCop: 5 }).success,
    ).toBe(true);
  });

  it('trims the description and rejects more than 1000 characters', () => {
    const ok = companyProfileSchema.parse({ ...base, description: '  hola  ' });
    expect(ok.description).toBe('hola');
    expect(
      companyProfileSchema.safeParse({ ...base, description: 'x'.repeat(1001) })
        .success,
    ).toBe(false);
  });
});
