import type { ReactNode } from 'react';
import type { DegradedCause } from '@/lib/api-types';
import type { MatchState } from '@/lib/match-state';
import { ProcessCard } from './process-card';

const NOTICES: Record<DegradedCause, string> = {
  'no-llm':
    'Mostramos los resultados sin ordenar con IA, así que pueden ser menos precisos por ahora.',
  error:
    'Mostramos los resultados sin ordenar con IA, así que pueden ser menos precisos por ahora.',
  budget:
    'Alcanzamos el límite de uso de IA de este mes; los resultados no están ordenados con IA y pueden ser menos precisos.',
  'rate-limit':
    'Se alcanzó el límite diario de búsquedas con IA desde tu conexión; esta búsqueda no se ordenó con IA y puede ser menos precisa.',
};

const STATUS: Partial<Record<MatchState['status'], string>> = {
  searching: 'Buscando procesos abiertos…',
  ranking: 'Ordenando con IA…',
};

export function MatchList({
  state,
  onRetry,
  nudge,
}: {
  state: MatchState;
  onRetry: () => void;
  nudge?: ReactNode;
}) {
  const now = new Date();
  const { status, shown, degraded } = state;
  return (
    <section className="min-w-0 max-w-[56rem] space-y-4">
      <div aria-live="polite" className="space-y-4">
        <p className="text-sm text-tinta-suave">{STATUS[status]}</p>
        {(degraded || nudge) && (
          <div className="space-y-2 rounded-r-lg border-l-4 border-sello bg-sello-fondo px-4 py-3">
            {degraded && (
              <p>
                {degraded === 'error' && shown.some((m) => m.reason)
                  ? 'La clasificación con IA se interrumpió; mostramos primero los procesos que alcanzó a revisar y luego el resto sin ordenar.'
                  : NOTICES[degraded]}
              </p>
            )}
            {nudge}
          </div>
        )}
        {status === 'error' && (
          <div className="space-y-3">
            <p>No pudimos buscar en este momento.</p>
            <button
              type="button"
              onClick={onRetry}
              className="min-h-12 rounded-lg bg-sello px-4 font-bold text-papel"
            >
              Intentar de nuevo
            </button>
          </div>
        )}
        {status === 'done' && shown.length === 0 && (
          <p>
            No encontramos procesos abiertos para este perfil. Prueba con más
            departamentos o un rango de contrato más amplio.
          </p>
        )}
      </div>
      <ol className="space-y-3">
        {shown.map(({ process, reason }) => (
          <ProcessCard
            key={process.id}
            view={process}
            reason={reason}
            now={now}
          />
        ))}
      </ol>
    </section>
  );
}
