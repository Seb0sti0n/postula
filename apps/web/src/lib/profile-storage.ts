import type { CompanyProfile } from './api-types';

const KEY = 'postula.profile.v1';

export function saveProfile(profile: CompanyProfile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
  } catch {
    // Storage blocked or full: the profile simply isn't remembered.
  }
}

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
const money = (v: unknown): number | null | undefined =>
  v === null || (typeof v === 'number' && Number.isFinite(v)) ? v : undefined;

/** Returns the saved profile minus ids the API no longer knows, or null if absent/invalid. */
export function loadProfile(
  categoryIds: Set<string>,
  departments: Set<string>,
): Partial<CompanyProfile> | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return null;
    const p: unknown = JSON.parse(raw);
    if (typeof p !== 'object' || p === null) return null;
    const o = p as Record<string, unknown>;
    const cats = strings(o.categoryIds);
    const deps = strings(o.departments);
    const minCop = money(o.minCop);
    const maxCop = money(o.maxCop);
    if (!cats || !deps || typeof o.description !== 'string') return null;
    if (minCop === undefined || maxCop === undefined) return null;
    return {
      categoryIds: cats.filter((c) => categoryIds.has(c)),
      description: o.description,
      departments: deps.filter((d) => departments.has(d)),
      minCop,
      maxCop,
    };
  } catch {
    return null;
  }
}
