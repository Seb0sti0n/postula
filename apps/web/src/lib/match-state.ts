import type { DegradedCause, MatchEvent, ProcessView } from './api-types';

export const MAX_SHOWN = 15;

export type MatchState = {
  status: 'searching' | 'ranking' | 'done' | 'error';
  candidates: ProcessView[];
  shown: { process: ProcessView; reason: string | null }[];
  degraded: DegradedCause | null;
};

export const initialMatchState: MatchState = {
  status: 'searching',
  candidates: [],
  shown: [],
  degraded: null,
};

/** The matches so far, then the candidates not yet shown in retrieval order, without reasons. */
function fillShown(state: MatchState): MatchState['shown'] {
  const seen = new Set(state.shown.map((m) => m.process.id));
  const rest = state.candidates
    .filter((p) => !seen.has(p.id))
    .map((process) => ({ process, reason: null }));
  return [...state.shown, ...rest].slice(0, MAX_SHOWN);
}

export function reduceMatch(state: MatchState, event: MatchEvent): MatchState {
  switch (event.type) {
    case 'candidates':
      return { ...state, status: 'ranking', candidates: event.processes };
    case 'match': {
      const process = state.candidates.find((p) => p.id === event.id);
      if (!process || state.shown.some((m) => m.process.id === event.id)) {
        return state;
      }
      return {
        ...state,
        shown: [...state.shown, { process, reason: event.reason }],
      };
    }
    case 'done':
      return event.degraded
        ? {
            ...state,
            status: 'done',
            degraded: event.cause,
            shown: fillShown(state),
          }
        : { ...state, status: 'done' };
  }
}

/** For a network error, or a stream that ended without `done`. */
export function failMatch(state: MatchState): MatchState {
  if (state.candidates.length === 0) return { ...state, status: 'error' };
  return {
    ...state,
    status: 'done',
    degraded: 'error',
    shown: fillShown(state),
  };
}
