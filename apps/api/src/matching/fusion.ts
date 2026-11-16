import type { SearchHit } from '../processes/processes.repository.js';

/** Reciprocal rank fusion; hits sharing a contentKey are one item and keep the best-ranked id. */
export function fuse(lists: SearchHit[][], limit: number, k = 60): SearchHit[] {
  const items = new Map<string, SearchHit>();
  for (const list of lists) {
    const seen = new Set<string>();
    list.forEach((hit, index) => {
      if (seen.has(hit.contentKey)) return; // a list counts an item once
      seen.add(hit.contentKey);
      const add = 1 / (k + index + 1);
      const item = items.get(hit.contentKey);
      if (item) item.score += add;
      else items.set(hit.contentKey, { ...hit, score: add });
    });
  }
  return [...items.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
