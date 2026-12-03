'use client';

import { useEffect, useState } from 'react';
import type { HistoryResponse } from '@/lib/api-types';
import { formatCop } from '@/lib/format';

type State =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; data: HistoryResponse };

const count = (n: number) => `${n} ${n === 1 ? 'contrato' : 'contratos'}`;

export function EntityHistory({
  processId,
  entity,
}: {
  processId: string;
  entity: string;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ kind: 'loading' });
    fetch(`/api/processes/${encodeURIComponent(processId)}/history`, {
      signal: ctrl.signal,
    })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<HistoryResponse>;
      })
      .then(
        (data) => !ctrl.signal.aborted && setState({ kind: 'ready', data }),
        () => !ctrl.signal.aborted && setState({ kind: 'failed' }),
      );
    return () => ctrl.abort();
  }, [processId]);

  if (state.kind === 'ready' && state.data.status === 'no-code') return null;

  const h = state.kind === 'ready' ? state.data.history : null;
  const unavailable =
    state.kind === 'failed' ||
    (state.kind === 'ready' && (state.data.status !== 'ok' || !h));

  return (
    <section className="min-w-0 space-y-3">
      <h2 className="break-words text-lg font-semibold">
        Historial de {entity}
      </h2>
      <div aria-live="polite" className="space-y-3">
        {state.kind === 'loading' && (
          <p className="text-gray-600 dark:text-gray-400">
            Cargando historial…
          </p>
        )}
        {unavailable && (
          <p className="text-gray-600 dark:text-gray-400">
            No pudimos consultar el historial de esta entidad por ahora.
          </p>
        )}
        {h && h.contracts === 0 && (
          <p className="text-gray-600 dark:text-gray-400">
            Esta entidad no tiene contratos por convocatoria abierta desde{' '}
            {h.since.slice(0, 4)}.
          </p>
        )}
        {h && h.contracts > 0 && (
          <>
            <p>
              {`Desde enero de ${h.since.slice(0, 4)} firmó ${count(h.contracts)} por convocatoria abierta; ${h.pymeContracts === 1 ? '1 fue con una pyme' : `${h.pymeContracts} fueron con pymes`}.`}
              {h.medianCop !== null &&
                ` Valor típico: ${formatCop(h.medianCop)}.`}
            </p>
            {h.topWinners.length > 0 && (
              <>
                <h3 className="font-semibold">Quién gana más seguido</h3>
                <ul className="space-y-2">
                  {h.topWinners.map((w) => (
                    <li
                      key={`${w.name}|${w.isPyme}`}
                      className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg border border-gray-300 px-4 py-2 dark:border-gray-700"
                    >
                      <span className="min-w-0 break-words font-medium">
                        {w.name}
                        {w.isPyme && ' (pyme)'}
                      </span>
                      <span className="text-sm text-gray-600 dark:text-gray-400">
                        {count(w.contracts)} · {formatCop(w.totalCop)}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
