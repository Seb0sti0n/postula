import { sql } from 'drizzle-orm';
import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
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
      expect(new Set(c.unspscFamilies).size, c.id).toBe(
        c.unspscFamilies.length,
      );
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

  describe('after Spanish stemming', () => {
    let db: Db;
    beforeAll(async () => {
      db = await openTestDb();
    });
    afterAll(() => db.$client.end());

    // A phrase query matches any text that holds its lexemes in order, so a keyword
    // whose lexemes appear inside another category's keyword matches that one's texts too.
    it('no two categories share a keyword after Spanish stemming', async () => {
      const keywords = CATEGORIES.flatMap((c) =>
        c.keywords.map((k) => ({ id: c.id, k })),
      );
      const { rows } = await db.execute<{ lexemes: string[] }>(sql`
        select coalesce(
          (select array_agg(t.lexeme order by p)
           from unnest(to_tsvector('spanish', k)) t, unnest(t.positions) p),
          '{}') as lexemes
        from jsonb_array_elements_text(${JSON.stringify(keywords.map((x) => x.k))}::jsonb)
          with ordinality u(k, i)
        order by i`);
      const stems = keywords.map((x, i) => ({
        ...x,
        seq: ` ${rows[i].lexemes.join(' ')} `,
      }));
      const clashes = stems.flatMap((a) =>
        stems
          .filter((b) => a.id !== b.id && b.seq.includes(a.seq))
          .map((b) => `"${a.k}" (${a.id}) inside "${b.k}" (${b.id})`),
      );
      expect(clashes).toEqual([]);
    });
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
