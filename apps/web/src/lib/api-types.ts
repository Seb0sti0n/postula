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

// Mirrors DocumentStatus in apps/api/src/db/schema.ts.
export type DocumentStatus =
  | 'listed'
  | 'pending'
  | 'parsed'
  | 'no-text'
  | 'failed'
  | 'too-large'
  | 'unsupported'
  | 'skipped'
  | 'blocked';

// Mirrors DocumentView in apps/api/src/processes/processes.controller.ts.
export type DocumentView = {
  id: string;
  name: string;
  extension: string;
  sizeBytes: number | null;
  uploadedAt: string | null;
  url: string | null;
  source: 'secop' | 'upload';
  status: DocumentStatus;
};

// Mirrors ProcessDetail in apps/api/src/processes/processes.controller.ts.
export type ProcessDetail = {
  process: ProcessView & { descriptionFull: string; isOpen: boolean };
  documents: DocumentView[];
  documentsListed: boolean;
  chat: 'available' | 'no-llm';
};

// Mirrors ChatSource in apps/api/src/chat/chat-events.ts.
export type ChatSource = {
  n: number;
  documentName: string;
  page: number;
  url: string | null;
};

// Mirrors ChatEvent in apps/api/src/chat/chat-events.ts.
export type ChatEvent =
  | { type: 'sources'; sources: ChatSource[] }
  | { type: 'delta'; text: string }
  | { type: 'done'; degraded: false }
  | { type: 'done'; degraded: true; cause: DegradedCause };

// Mirrors EntityHistory in apps/api/src/history/secop-contracts.client.ts.
export type EntityHistory = {
  since: string;
  contracts: number;
  pymeContracts: number;
  medianCop: number | null;
  topWinners: {
    name: string;
    isPyme: boolean;
    contracts: number;
    totalCop: number;
  }[];
};

// Mirrors HistoryResponse in apps/api/src/processes/processes.controller.ts.
export type HistoryResponse = {
  status: 'ok' | 'unavailable' | 'no-code';
  history: EntityHistory | null;
};
