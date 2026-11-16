import type { SearchHit } from '../processes/processes.repository.js';

/**
 * Reciprocal rank fusion; hits sharing a contentKey are one item and keep the best-ranked id
 * (on a tie, the earlier list's id).
 */
export function fuse(lists: SearchHit[][], limit: number, k = 60): SearchHit[] {
  const items = new Map<string, { hit: SearchHit; bestRank: number }>();
  for (const list of lists) {
    const seen = new Set<string>();
    list.forEach((hit, index) => {
      if (seen.has(hit.contentKey)) return; // a list counts an item once
      seen.add(hit.contentKey);
      const rank = index + 1;
      const add = 1 / (k + rank);
      const item = items.get(hit.contentKey);
      if (!item) {
        items.set(hit.contentKey, {
          hit: { ...hit, score: add },
          bestRank: rank,
        });
        return;
      }
      item.hit.score += add;
      if (rank < item.bestRank) {
        item.bestRank = rank;
        item.hit.id = hit.id;
      }
    });
  }
  return [...items.values()]
    .map((i) => i.hit)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
