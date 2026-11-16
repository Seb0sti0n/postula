import type { ChatEvent, ChatSource, DegradedCause } from './api-types';

export type ChatTurn = {
  role: 'user' | 'assistant';
  content: string;
  sources: ChatSource[];
};

export type ChatState = {
  turns: ChatTurn[];
  status: 'idle' | 'answering' | 'error';
  disabled: DegradedCause | null;
};

export const MAX_TURNS = 12;

/** Adds the question and marks the chat as answering. */
export const askChat = (state: ChatState, question: string): ChatState => ({
  ...state,
  turns: [...state.turns, { role: 'user', content: question, sources: [] }],
  status: 'answering',
});

/** The assistant turn being written: the last turn, created on demand. */
function withPending(
  turns: ChatTurn[],
  patch: (t: ChatTurn) => ChatTurn,
): ChatTurn[] {
  const last = turns.at(-1);
  return last?.role === 'assistant'
    ? [...turns.slice(0, -1), patch(last)]
    : [...turns, patch({ role: 'assistant', content: '', sources: [] })];
}

const dropEmptyAnswer = (turns: ChatTurn[]): ChatTurn[] =>
  turns.at(-1)?.role === 'assistant' && turns.at(-1)!.content === ''
    ? turns.slice(0, -1)
    : turns;

/** A network error or a stream that ended without `done`. */
export const failChat = (state: ChatState): ChatState => ({
  ...state,
  turns: dropEmptyAnswer(state.turns),
  status: 'error',
});

export function reduceChat(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case 'sources':
      return {
        ...state,
        turns: withPending(state.turns, (t) => ({
          ...t,
          sources: event.sources,
        })),
      };
    case 'delta':
      return {
        ...state,
        turns: withPending(state.turns, (t) => ({
          ...t,
          content: t.content + event.text,
        })),
      };
    case 'done':
      if (!event.degraded) return { ...state, status: 'idle' };
      if (event.cause === 'error') return failChat(state);
      return {
        ...state,
        turns: dropEmptyAnswer(state.turns),
        status: 'idle',
        disabled: event.cause,
      };
  }
}
