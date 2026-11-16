import type { ProcessView } from '@/lib/api-types';
import { formatCop, formatDeadline, formatRelative } from '@/lib/format';

export function ProcessCard({
  view,
  reason,
  now,
}: {
  view: ProcessView;
  reason: string | null;
  now: Date;
}) {
  const place = [view.city, view.department].filter(Boolean).join(', ');
  return (
    <article className="min-w-0 space-y-2 rounded-lg border border-gray-300 p-4 dark:border-gray-700">
      <h3 className="break-words text-lg font-semibold leading-snug">
        {view.reference ?? view.description.slice(0, 80)}
      </h3>
      <p className="break-words font-medium">{view.entity}</p>
      {place && (
        <p className="break-words text-sm text-gray-600 dark:text-gray-400">
          {place}
        </p>
      )}
      {view.modality && (
        <p className="break-words text-sm text-gray-600 dark:text-gray-400">
          {view.modality}
        </p>
      )}
      <p className="font-semibold">{formatCop(view.basePriceCop)}</p>
      <p className="text-sm">
        Cierra el {formatDeadline(view.offerDeadline)} (
        {formatRelative(view.offerDeadline, now)})
      </p>
      {reason && (
        <p className="break-words italic text-gray-700 dark:text-gray-300">
          {reason}
        </p>
      )}
      {view.secopUrl && (
        <a
          href={view.secopUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block text-sm font-semibold text-blue-700 underline dark:text-blue-400"
        >
          Ver en SECOP
        </a>
      )}
    </article>
  );
}
