import { getCategory } from '../categories/categories.js';
import type { CompanyProfile } from './profile.js';
import { embeddingQuery, keywordTerms } from './search-terms.js';

const profile = (over: Partial<CompanyProfile> = {}): CompanyProfile => ({
  categoryIds: ['desarrollo-software'],
  description: '',
  departments: [],
  minCop: null,
  maxCop: null,
  ...over,
});

describe('keywordTerms', () => {
  it('starts with the category keywords', () => {
    const keywords = getCategory('desarrollo-software').keywords;
    expect(keywordTerms(profile()).slice(0, keywords.length)).toEqual(keywords);
  });

  it('adds free-text words longer than three letters', () => {
    const terms = keywordTerms(
      profile({ description: 'Venta de sillas, mesas y pc' }),
    );
    expect(terms).toEqual(expect.arrayContaining(['venta', 'sillas', 'mesas']));
    expect(terms).not.toContain('de');
    expect(terms).not.toContain('pc');
  });

  it('adds the unaccented spelling of accented terms', () => {
    const terms = keywordTerms(profile({ description: 'papelería' }));
    expect(terms).toEqual(expect.arrayContaining(['papelería', 'papeleria']));
  });

  it('has no duplicates', () => {
    const terms = keywordTerms(profile({ description: 'software software' }), [
      'software',
    ]);
    expect(new Set(terms).size).toBe(terms.length);
  });

  it('lowercases free-text words before deduplicating', () => {
    const terms = keywordTerms(
      profile({ categoryIds: [], description: 'Venta venta VENTA' }),
    );
    expect(terms).toEqual(['venta']);
  });

  it('puts extra terms last', () => {
    expect(keywordTerms(profile(), ['zzz extra']).at(-1)).toBe('zzz extra');
  });
});

describe('embeddingQuery', () => {
  it('joins category names and the description', () => {
    const p = profile({
      categoryIds: ['desarrollo-software', 'licencias-software'],
      description: 'Hacemos apps',
    });
    const names = ['desarrollo-software', 'licencias-software']
      .map((id) => getCategory(id).name)
      .join(', ');
    expect(embeddingQuery(p)).toBe(`${names}. Hacemos apps`);
  });
});
