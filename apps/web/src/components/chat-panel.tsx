'use client';

import { useEffect, useRef, useState } from 'react';
import type { ChatEvent, CompanyProfile, DegradedCause } from '@/lib/api-types';
import { renderCitations } from '@/lib/citations';
import {
  askChat,
  failChat,
  MAX_TURNS,
  reduceChat,
  type ChatState,
  type ChatTurn,
} from '@/lib/chat-state';
import { readNdjson } from '@/lib/match-stream';
import { hasQualifications, type Qualifications } from '@/lib/qualifications';

const DISABLED_TEXT: Record<DegradedCause, string> = {
  'no-llm':
    'El chat no está disponible porque no hay IA configurada en este momento.',
  budget:
    'Alcanzamos el límite de uso de IA de este mes; el chat vuelve el próximo mes.',
  'rate-limit':
    'Se alcanzó el límite diario de preguntas con IA desde tu conexión; vuelve mañana.',
  error: 'No pudimos responder. Intenta de nuevo.',
};

const isChatEvent = (v: unknown): v is ChatEvent => {
  const type = (v as { type?: unknown } | null)?.type;
  return type === 'sources' || type === 'delta' || type === 'done';
};

const storageKey = (processId: string) => `postula.chat.v1.${processId}`;

function loadTurns(processId: string): ChatTurn[] {
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(storageKey(processId)) ?? '[]',
    );
    return Array.isArray(raw)
      ? raw
          .filter(
            (t): t is ChatTurn =>
              (t?.role === 'user' || t?.role === 'assistant') &&
              typeof t.content === 'string' &&
              Array.isArray(t.sources),
          )
          .slice(-MAX_TURNS)
      : [];
  } catch {
    return [];
  }
}

function saveTurns(processId: string, turns: ChatTurn[]): void {
  try {
    localStorage.setItem(
      storageKey(processId),
      JSON.stringify(turns.slice(-MAX_TURNS)),
    );
  } catch {
    // Storage blocked or full: the history simply isn't remembered.
  }
}

type Props = {
  processId: string;
  clientId: string;
  profile: Partial<CompanyProfile> | null;
  qualifications: Qualifications;
  chat: 'available' | 'no-llm';
  hasParsed: boolean;
};

export function ChatPanel({
  processId,
  clientId,
  profile,
  qualifications,
  chat,
  hasParsed,
}: Props) {
  const [state, setState] = useState<ChatState>({
    turns: [],
    status: 'idle',
    disabled: chat === 'no-llm' ? 'no-llm' : null,
  });
  const [draft, setDraft] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    // Read storage only after mount, so server and first client render match.
    setState((s) => ({ ...s, turns: loadTurns(processId) }));
    setLoadedFor(processId);
    return () => abortRef.current?.abort();
  }, [processId]);

  useEffect(() => {
    // Save only once this process's history is in state, or we'd overwrite it with stale turns.
    if (loadedFor === processId && state.status !== 'answering')
      saveTurns(processId, state.turns);
  }, [processId, loadedFor, state.turns, state.status]);

  const send = async (turns: ChatTurn[]) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let window = turns.slice(-MAX_TURNS);
    while (window[0]?.role === 'assistant') window = window.slice(1);
    try {
      const res = await fetch(
        `/api/processes/${encodeURIComponent(processId)}/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: window.map((t) => ({
              role: t.role,
              content: t.content.slice(0, 2000),
            })),
            clientId,
            // The API rejects a profile without categories; the chat works without one.
            ...(profile?.categoryIds?.length ? { profile } : {}),
            ...(hasQualifications(qualifications) ? { qualifications } : {}),
          }),
          signal: ctrl.signal,
        },
      );
      if (!res.ok || !res.body) throw new Error(String(res.status));
      let finished = false;
      for await (const event of readNdjson(res.body, isChatEvent)) {
        if (ctrl.signal.aborted) return;
        finished ||= event.type === 'done';
        setState((s) => reduceChat(s, event));
      }
      if (!finished && !ctrl.signal.aborted) setState(failChat);
    } catch {
      if (!ctrl.signal.aborted) setState(failChat);
    }
  };

  const ask = (question: string, from: ChatState = state) => {
    const next = askChat(from, question);
    setState(next);
    void send(next.turns);
  };

  const submit = () => {
    const q = draft.trim();
    if (!q || state.disabled) return;
    setDraft('');
    ask(q);
  };

  const retry = () => {
    const last = state.turns.findLastIndex((t) => t.role === 'user');
    if (last < 0) return;
    // Drop the failed question and its partial answer; asking adds the question back.
    ask(state.turns[last]!.content, {
      ...state,
      turns: state.turns.slice(0, last),
    });
  };

  const lastTurn = state.turns.at(-1);
  const answer = lastTurn?.role === 'assistant' ? lastTurn : null;
  const history = answer ? state.turns.slice(0, -1) : state.turns;

  return (
    <aside
      aria-label="Chat del proceso"
      className="space-y-3 rounded-xl border-2 border-linea bg-superficie p-4 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto"
    >
      <h2 className="text-xl font-extrabold">Pregunta sobre este proceso</h2>
      <div className="space-y-3">
        {history.map((t, i) => (
          <p key={i} className={turnClass(t)}>
            {t.role === 'user'
              ? t.content
              : renderCitations(t.content, t.sources)}
          </p>
        ))}
        {/* Always mounted, so the first words of an answer are announced too. */}
        <div aria-live="polite" aria-busy={state.status === 'answering'}>
          {answer && (
            <p className={turnClass(answer)}>
              {renderCitations(answer.content, answer.sources)}
            </p>
          )}
          {state.disabled && <p>{DISABLED_TEXT[state.disabled]}</p>}
        </div>
        {state.status === 'error' && (
          <div className="space-y-2">
            <p>{DISABLED_TEXT.error}</p>
            <button
              type="button"
              onClick={retry}
              className="min-h-12 rounded-lg border-2 border-linea px-4 font-bold"
            >
              Intentar de nuevo
            </button>
          </div>
        )}
      </div>
      {/* Disabled for good this session: show only why, not a box that looks usable. */}
      {!state.disabled && (
        <>
          {!hasParsed && (
            <p className="text-tinta-suave">
              Todavía no hay documentos leídos; respondo solo con los datos del
              proceso.
            </p>
          )}
          {chat === 'available' && !hasQualifications(qualifications) && (
            <p className="text-tinta-suave">
              <a href="/#mejora" className="underline">
                Sin tu RUP, experiencia e indicadores no puedo decirte si
                cumples los requisitos.
              </a>
            </p>
          )}
          <label className="block space-y-1">
            <span className="mb-1 block text-sm font-semibold">
              Pregunta sobre este proceso, p. ej. ¿qué experiencia piden?
            </span>
            <textarea
              value={draft}
              maxLength={2000}
              rows={3}
              placeholder="Pregunta sobre este proceso, p. ej. ¿qué experiencia piden?"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              className="w-full rounded-lg border-2 border-linea bg-papel px-3 py-2"
            />
          </label>
          <button
            type="button"
            onClick={submit}
            className="min-h-12 rounded-lg bg-sello px-4 font-bold text-papel"
          >
            Preguntar
          </button>
        </>
      )}
    </aside>
  );
}

function turnClass(t: ChatTurn): string {
  return t.role === 'user'
    ? 'ml-auto w-fit max-w-full whitespace-pre-wrap break-words rounded-xl bg-sello-fondo px-4 py-2'
    : 'whitespace-pre-wrap break-words';
}
