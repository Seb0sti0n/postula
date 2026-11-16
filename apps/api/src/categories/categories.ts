import data from './categories.json' with { type: 'json' };

/**
 * A kind of business a company picks in the app. `id` is stored in profiles and eval
 * files, so it never changes. `description` says what the business does and does not
 * do; the re-ranker and the relevance judge read it.
 */
export type Category = {
  id: string;
  name: string;
  description: string;
  /** UNSPSC segment + family, e.g. `8111`. */
  unspscFamilies: string[];
  /** Spanish phrases an entity writes in a process description. */
  keywords: string[];
};

export const CATEGORIES: readonly Category[] = data;

const byId = new Map(CATEGORIES.map((c) => [c.id, c]));

export function getCategory(id: string): Category {
  const category = byId.get(id);
  if (!category) throw new Error(`Unknown category: ${id}`);
  return category;
}
