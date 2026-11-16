import { describe, expect, it } from 'vitest';
import type { ChatEvent } from './api-types';
import { askChat, failChat, reduceChat, type ChatState } from './chat-state';

const start: ChatState = { turns: [], status: 'idle', disabled: null };
const run = (events: ChatEvent[]) =>
  events.reduce(reduceChat, askChat(start, '¿Qué piden?'));
const src = { n: 1, documentName: 'pliego.pdf', page: 3, url: null };

describe('reduceChat', () => {
  it('deltas build the answer in order', () => {
    const s = run([
      { type: 'delta', text: 'Piden ' },
      { type: 'delta', text: 'experiencia.' },
      { type: 'done', degraded: false },
    ]);
    expect(s.turns.map((t) => t.content)).toEqual([
      '¿Qué piden?',
      'Piden experiencia.',
    ]);
    expect(s.status).toBe('idle');
  });

  it('sources attach to the answer', () => {
    const s = run([
      { type: 'sources', sources: [src] },
      { type: 'delta', text: 'Sí [1]' },
    ]);
    expect(s.turns[1].sources).toEqual([src]);
    expect(s.turns[1].content).toBe('Sí [1]');
  });

  it('budget disables the chat', () => {
    const s = run([{ type: 'done', degraded: true, cause: 'budget' }]);
    expect(s.disabled).toBe('budget');
    expect(s.status).toBe('idle');
    expect(s.turns).toHaveLength(1);
  });

  it('an error keeps the partial answer and allows retry', () => {
    const s = run([
      { type: 'delta', text: 'Piden' },
      { type: 'done', degraded: true, cause: 'error' },
    ]);
    expect(s.status).toBe('error');
    expect(s.disabled).toBeNull();
    expect(s.turns[1].content).toBe('Piden');
  });

  it('failChat with an empty answer removes it', () => {
    const s = failChat(run([{ type: 'sources', sources: [src] }]));
    expect(s.status).toBe('error');
    expect(s.turns).toHaveLength(1);
  });
});
