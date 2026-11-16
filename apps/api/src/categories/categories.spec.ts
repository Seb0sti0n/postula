import { normalizeText } from '../secop/normalize.js';
import { CATEGORIES, getCategory } from './categories.js';

describe('CATEGORIES', () => {
  it('has between 30 and 50 categories with unique ids', () => {
    expect(CATEGORIES.length).toBeGreaterThanOrEqual(30);
    expect(CATEGORIES.length).toBeLessThanOrEqual(50);
    expect(new Set(CATEGORIES.map((c) => c.id)).size).toBe(CATEGORIES.length);
  });

  it('every category is complete', () => {
    for (const c of CATEGORIES) {
      expect(c.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(c.name.trim(), c.id).not.toBe('');
      expect(c.description.trim(), c.id).not.toBe('');
      expect(c.unspscFamilies.length, c.id).toBeGreaterThan(0);
      for (const f of c.unspscFamilies) expect(f, c.id).toMatch(/^\d{4}$/);
      expect(c.keywords.length, c.id).toBeGreaterThanOrEqual(8);
      expect(c.keywords.length, c.id).toBeLessThanOrEqual(20);
    }
  });

  it('no keyword repeats across categories after normalizeText', () => {
    const owner = new Map<string, string>();
    const repeats: string[] = [];
    for (const c of CATEGORIES) {
      for (const k of c.keywords) {
        const key = normalizeText(k);
        const first = owner.get(key);
        if (first !== undefined) repeats.push(`${key}: ${first}, ${c.id}`);
        owner.set(key, c.id);
      }
    }
    expect(repeats).toEqual([]);
  });

  it('separates the kinds of business the spike confused', () => {
    const ids = CATEGORIES.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'desarrollo-software',
        'licencias-software',
        'distribucion-medicamentos',
        'servicios-salud',
      ]),
    );
  });
});

describe('getCategory', () => {
  it('returns a category by id', () => {
    expect(getCategory('desarrollo-software').id).toBe('desarrollo-software');
  });

  it('getCategory throws on an unknown id', () => {
    expect(() => getCategory('no-existe')).toThrow('no-existe');
  });
});
