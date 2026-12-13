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
    <section className="mt-9 min-w-0 space-y-3">
      <h2 className="break-words text-[1.375rem] font-extrabold">
        Historial de {entity}
      </h2>
      <div aria-live="polite" className="space-y-3">
        {state.kind === 'loading' && (
          <p className="text-tinta-suave">Cargando historial…</p>
        )}
        {unavailable && (
          <p className="text-tinta-suave">
            No pudimos consultar el historial de esta entidad por ahora.
          </p>
        )}
        {h && h.contracts === 0 && (
          <p className="text-tinta-suave">
            Esta entidad no tiene contratos por convocatoria abierta desde{' '}
            {h.since.slice(0, 4)}.
          </p>
        )}
        {h && h.contracts > 0 && (
          <>
            <p className="max-w-prose text-lg">
              {`Desde enero de ${h.since.slice(0, 4)} firmó ${count(h.contracts)} por convocatoria abierta; ${h.pymeContracts === 1 ? '1 fue con una pyme' : `${h.pymeContracts} fueron con pymes`}.`}
              {h.medianCop !== null &&
                ` Valor típico: ${formatCop(h.medianCop)}.`}
            </p>
            {h.topWinners.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <caption className="pb-2 text-left text-tinta-suave">
                    Quién gana más seguido
                  </caption>
                  <thead>
                    <tr className="text-tinta-suave">
                      <th
                        scope="col"
                        className="p-2 text-left text-sm font-bold"
                      >
                        Empresa
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap p-2 text-right text-sm font-bold"
                      >
                        Contratos
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap p-2 text-right text-sm font-bold"
                      >
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.topWinners.map((w) => (
                      <tr
                        key={`${w.name}|${w.isPyme}`}
                        className="border-t border-linea align-top"
                      >
                        <td className="wrap-anywhere p-2">
                          {w.name}
                          {w.isPyme && (
                            <>
                              {' '}
                              <span className="font-bold text-pyme">pyme</span>
                            </>
                          )}
                        </td>
                        <td className="whitespace-nowrap p-2 text-right">
                          {w.contracts}
                        </td>
                        <td className="whitespace-nowrap p-2 text-right">
                          {formatCop(w.totalCop)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
