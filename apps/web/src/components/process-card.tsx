import Link from 'next/link';
import type { ProcessView } from '@/lib/api-types';
import { formatCop, processTitle } from '@/lib/format';
import { DeadlineStamp } from './deadline-stamp';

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
      <article className="relative grid grid-cols-[auto_1fr] items-start gap-x-5 gap-y-3.5 rounded-xl border-2 border-linea bg-superficie p-4 [grid-template-areas:'sello_valor'_'texto_texto'] hover:border-sello has-[.card-link:focus-visible]:outline-3 has-[.card-link:focus-visible]:outline-offset-2 has-[.card-link:focus-visible]:outline-sello md:grid-cols-[auto_1fr_auto] md:[grid-template-areas:'sello_texto_valor']">
        <div className="[grid-area:sello]">
          <DeadlineStamp deadline={view.offerDeadline} now={now} />
        </div>
        <div className="min-w-0 space-y-2 [grid-area:texto]">
          <h2 className="line-clamp-3 break-words text-lg font-bold leading-snug">
            <Link
              href={`/procesos/${encodeURIComponent(view.id)}`}
              className="card-link outline-none after:absolute after:inset-0"
            >
              {processTitle(view)}
            </Link>
          </h2>
          <p className="break-words">{view.entity}</p>
          {(place || view.modality) && (
            <p className="flex flex-wrap gap-x-5 text-tinta-suave">
              {place && <span className="break-words">{place}</span>}
              {view.modality && (
                <span className="break-words">{view.modality}</span>
              )}
            </p>
          )}
          {reason && <p className="break-words italic">{reason}</p>}
          {view.secopUrl && (
            <a
              href={view.secopUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="relative z-10 inline-block py-2 font-bold text-sello underline"
            >
              Ver en SECOP
            </a>
          )}
        </div>
        <p className="self-center text-right text-lg font-extrabold [grid-area:valor] md:self-start">
          {formatCop(view.basePriceCop)}
        </p>
      </article>
    </li>
  );
}
