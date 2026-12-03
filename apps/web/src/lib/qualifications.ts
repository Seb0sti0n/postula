// Mirrors Qualifications in apps/api/src/chat/qualifications.ts.
export type Qualifications = {
  rupRegistered: boolean | null;
  rupCodes: string[];
  yearsExperience: number | null;
  pastContracts: string;
  assetsCop: number | null;
  liquidityRatio: number | null;
  debtRatio: number | null; // percent
  teamSize: number | null;
  certifications: string;
};

const KEY = 'postula.qualifications.v1';

export const EMPTY_QUALIFICATIONS: Qualifications = {
  rupRegistered: null,
  rupCodes: [],
  yearsExperience: null,
  pastContracts: '',
  assetsCop: null,
  liquidityRatio: null,
  debtRatio: null,
  teamSize: null,
  certifications: '',
};

export const hasQualifications = (q: Qualifications): boolean =>
  Object.values(q).some((v) =>
    Array.isArray(v) ? v.length > 0 : v !== null && v !== '',
  );

/** Keeps what the API accepts: unique 8-digit codes, at most 20. */
export const parseCodes = (text: string): string[] =>
  [...new Set(text.split(/[,\s]+/).filter((c) => /^\d{8}$/.test(c)))].slice(
    0,
    20,
  );

export function saveQualifications(q: Qualifications): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(q));
  } catch {
    // Storage blocked or full: the qualifications simply aren't remembered.
  }
}

const num = (v: unknown, max: number, int: boolean): number | null =>
  typeof v === 'number' &&
  v >= 0 &&
  v <= max &&
  (int ? Number.isInteger(v) : Number.isFinite(v))
    ? v
    : null;
const text = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.slice(0, max) : '';

/**
 * Returns the saved qualifications with each invalid field emptied: the API rejects the
 * whole chat request if one value is out of bounds.
 */
export function loadQualifications(): Qualifications {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return EMPTY_QUALIFICATIONS;
    const o: unknown = JSON.parse(raw);
    if (typeof o !== 'object' || o === null) return EMPTY_QUALIFICATIONS;
    const q = o as Record<string, unknown>;
    return {
      rupRegistered:
        typeof q.rupRegistered === 'boolean' ? q.rupRegistered : null,
      rupCodes: Array.isArray(q.rupCodes)
        ? parseCodes(q.rupCodes.filter((c) => typeof c === 'string').join(' '))
        : [],
      yearsExperience: num(q.yearsExperience, 100, true),
      pastContracts: text(q.pastContracts, 1000),
      assetsCop: num(q.assetsCop, Number.MAX_SAFE_INTEGER, true),
      liquidityRatio: num(q.liquidityRatio, Infinity, false),
      debtRatio: num(q.debtRatio, 1000, false),
      teamSize: num(q.teamSize, 100000, true),
      certifications: text(q.certifications, 500),
    };
  } catch {
    return EMPTY_QUALIFICATIONS;
  }
}
