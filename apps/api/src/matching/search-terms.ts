import { getCategory } from '../categories/categories.js';
import { normalizeText } from '../secop/normalize.js';
import type { CompanyProfile } from './profile.js';

/** Category keywords, then free-text words over 3 letters, then `extraTerms`, each also unaccented. */
export function keywordTerms(
  profile: CompanyProfile,
  extraTerms: string[] = [],
): string[] {
  // shortcut: crude word rule (any word over 3 letters); the eval measures it.
  const words = profile.description
    .split(/[^\p{L}]+/u)
    .filter((w) => Array.from(w).length > 3)
    .map((w) => w.toLowerCase());
  const withPlain = (list: string[]) => [...list, ...list.map(normalizeText)];
  return [
    ...new Set([
      ...withPlain(
        profile.categoryIds.flatMap((id) => getCategory(id).keywords),
      ),
      ...withPlain(words),
      ...withPlain(extraTerms),
    ]),
  ];
}

export function embeddingQuery(profile: CompanyProfile): string {
  const names = profile.categoryIds.map((id) => getCategory(id).name);
  return `${names.join(', ')}. ${profile.description}`;
}
