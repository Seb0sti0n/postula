import type { ProcessDetail } from '@/lib/api-types';
import {
  formatCop,
  formatDeadline,
  formatRelative,
  processTitle,
} from '@/lib/format';

export function ProcessData({
  process: p,
  now,
}: {
  process: ProcessDetail['process'];
  now: Date;
}) {
  const place = [p.city, p.department].filter(Boolean).join(', ');
  return (
    <section className="min-w-0 space-y-2">
      <h1 className="line-clamp-3 break-words text-2xl font-bold leading-snug">
        {processTitle(p)}
      </h1>
      <p className="break-words font-medium">{p.entity}</p>
      {place && (
        <p className="break-words text-sm text-gray-600 dark:text-gray-400">
          {place}
        </p>
      )}
      {p.modality && (
        <p className="break-words text-sm text-gray-600 dark:text-gray-400">
          {p.modality}
        </p>
      )}
      <p className="font-semibold">{formatCop(p.basePriceCop)}</p>
      <p className="text-sm">
        Cierra el {formatDeadline(p.offerDeadline)} (
        {formatRelative(p.offerDeadline, now)})
      </p>
      {!p.isOpen && (
        <p className="font-semibold">Este proceso ya no recibe ofertas.</p>
      )}
      <p className="whitespace-pre-line break-words">{p.descriptionFull}</p>
      {p.secopUrl && (
        <a
          href={p.secopUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block text-sm font-semibold text-blue-700 underline dark:text-blue-400"
        >
          Ver en SECOP
        </a>
      )}
    </section>
  );
}
