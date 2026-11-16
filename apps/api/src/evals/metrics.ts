import type { EvalProfile } from './judge.js';

export const K = 15;

export type EvalConfig = {
  name: string;
  /** Ranked process ids. */
  run(profile: EvalProfile, now: Date): Promise<string[]>;
};
export type ConfigScore = {
  name: string;
  precision: number;
  /** Null when no profile has a relevant process. */
  recall: number | null;
  unjudged: number;
};

export function precisionAtK(
  ranked: string[],
  relevant: Set<string>,
  k = K,
): number {
  const top = ranked.slice(0, k);
  return top.length === 0
    ? 0
    : top.filter((id) => relevant.has(id)).length / top.length;
}

export function recallAtK(
  ranked: string[],
  relevant: Set<string>,
  k = K,
): number | null {
  if (relevant.size === 0) return null;
  return (
    ranked.slice(0, k).filter((id) => relevant.has(id)).length / relevant.size
  );
}

export function unjudgedAtK(
  ranked: string[],
  judged: Set<string>,
  k = K,
): number {
  return ranked.slice(0, k).filter((id) => !judged.has(id)).length;
}
