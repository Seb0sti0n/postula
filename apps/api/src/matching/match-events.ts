import type { ProcessRecord } from '../processes/processes.repository.js';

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

export type DegradedCause = 'no-llm' | 'budget' | 'rate-limit' | 'error';

export type MatchEvent =
  | { type: 'candidates'; processes: ProcessView[] }
  | { type: 'match'; id: string; reason: string }
  | { type: 'done'; degraded: false }
  | { type: 'done'; degraded: true; cause: DegradedCause };

const DESCRIPTION_CHARS = 300;

export function toView(record: ProcessRecord): ProcessView {
  return {
    id: record.id,
    entity: record.entity,
    reference: record.reference,
    description: Array.from(record.description)
      .slice(0, DESCRIPTION_CHARS)
      .join(''),
    department: record.department,
    city: record.city,
    modality: record.modality,
    basePriceCop: record.basePriceCop,
    offerDeadline: record.offerDeadline.toISOString(),
    secopUrl: record.secopUrl,
  };
}
