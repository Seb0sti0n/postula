// Mirrors CompanyProfile in apps/api/src/matching/profile.ts.
export type CompanyProfile = {
  categoryIds: string[];
  description: string;
  departments: string[];
  minCop: number | null;
  maxCop: number | null;
};

// Mirrors ProcessView in apps/api/src/matching/match-events.ts.
export type ProcessView = {
  id: string;
  entity: string;
  reference: string | null;
  description: string;
  department: string | null;
  city: string | null;
  modality: string | null;
  basePriceCop: number | null;
  offerDeadline: string;
  secopUrl: string | null;
};

// Mirrors DegradedCause in apps/api/src/matching/match-events.ts.
export type DegradedCause = 'no-llm' | 'budget' | 'rate-limit' | 'error';

// Mirrors MatchEvent in apps/api/src/matching/match-events.ts.
export type MatchEvent =
  | { type: 'candidates'; processes: ProcessView[] }
  | { type: 'match'; id: string; reason: string }
  | { type: 'done'; degraded: false }
  | { type: 'done'; degraded: true; cause: DegradedCause };
