import Link from 'next/link';
import type { ProcessView } from '@/lib/api-types';
import {
  formatCop,
  formatDeadline,
  formatRelative,
  processTitle,
} from '@/lib/format';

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
    <li className="min-w-0">
      {/* The title link stretches over the whole card; the SECOP link sits above it. */}
      <article className="relative space-y-2 rounded-lg border border-gray-300 p-4 hover:border-blue-700 has-[.card-link:focus-visible]:outline-2 has-[.card-link:focus-visible]:outline-offset-2 has-[.card-link:focus-visible]:outline-blue-700 dark:border-gray-700 dark:hover:border-blue-400">
        <h2 className="line-clamp-3 break-words text-lg font-semibold leading-snug">
          <Link
            href={`/procesos/${encodeURIComponent(view.id)}`}
            className="card-link outline-none after:absolute after:inset-0"
          >
            {processTitle(view)}
          </Link>
        </h2>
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
            className="relative z-10 inline-block py-2 text-sm font-semibold text-blue-700 underline dark:text-blue-400"
          >
            Ver en SECOP
          </a>
        )}
      </article>
    </li>
  );
}
