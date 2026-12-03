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
    Array.isArray(v)
      ? v.length > 0
      : typeof v === 'string'
        ? v.trim() !== ''
        : v !== null,
  );

const MAX_CODES = 20;

/** Splits typed text into what the API accepts (unique 6 or 8-digit codes, at most 20) and the rest. */
export function parseCodes(text: string): {
  codes: string[];
  ignored: string[];
} {
  const codes: string[] = [];
  const ignored: string[] = [];
  for (const t of text.split(/[,\s]+/).filter(Boolean)) {
    const ok =
      /^\d{6}(\d{2})?$/.test(t) &&
      !codes.includes(t) &&
      codes.length < MAX_CODES;
    (ok ? codes : ignored).push(t);
  }
  return { codes, ignored };
}

// Bounds of the numeric fields, shared with the form's inputs; no max means unbounded.
export const NUMBER_LIMITS: Record<
  'yearsExperience' | 'assetsCop' | 'liquidityRatio' | 'debtRatio' | 'teamSize',
  { max?: number; int: boolean }
> = {
  yearsExperience: { max: 100, int: true },
  assetsCop: { max: Number.MAX_SAFE_INTEGER, int: true },
  liquidityRatio: { int: false },
  debtRatio: { max: 1000, int: false },
  teamSize: { max: 100000, int: true },
};
export const TEXT_MAX = { pastContracts: 1000, certifications: 500 } as const;

export function saveQualifications(q: Qualifications): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(q));
  } catch {
    // Storage blocked or full: the qualifications simply aren't remembered.
  }
}

const num = (v: unknown, key: keyof typeof NUMBER_LIMITS): number | null => {
  const { int, max } = NUMBER_LIMITS[key];
  return typeof v === 'number' &&
    v >= 0 &&
    (max === undefined || v <= max) &&
    (int ? Number.isInteger(v) : Number.isFinite(v))
    ? v
    : null;
};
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
            .codes
        : [],
      yearsExperience: num(q.yearsExperience, 'yearsExperience'),
      pastContracts: text(q.pastContracts, TEXT_MAX.pastContracts),
      assetsCop: num(q.assetsCop, 'assetsCop'),
      liquidityRatio: num(q.liquidityRatio, 'liquidityRatio'),
      debtRatio: num(q.debtRatio, 'debtRatio'),
      teamSize: num(q.teamSize, 'teamSize'),
      certifications: text(q.certifications, TEXT_MAX.certifications),
    };
  } catch {
    return EMPTY_QUALIFICATIONS;
  }
}
