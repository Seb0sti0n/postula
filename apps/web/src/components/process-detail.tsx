import type { ProcessDetail } from '@/lib/api-types';
import {
  calmCaps,
  formatCop,
  formatDeadline,
  processTitle,
} from '@/lib/format';
import { DeadlineStamp } from './deadline-stamp';

export function ProcessData({
  process: p,
  now,
}: {
  process: ProcessDetail['process'];
  now: Date;
}) {
  const place = [p.city, p.department].filter(Boolean).join(', ');
  const facts = [
    ['Valor', formatCop(p.basePriceCop)],
    ['Cierra', formatDeadline(p.offerDeadline)],
    ['Lugar', place],
    ['Modalidad', p.modality],
  ].filter(([, value]) => value);
  return (
    <section className="min-w-0">
      <div className="grid grid-cols-[1fr_auto] items-start gap-4">
        <div className="min-w-0">
          <h1 className="line-clamp-3 break-words text-[clamp(1.5rem,1.2rem+1.2vw,2.25rem)] font-extrabold leading-tight">
            {processTitle(p)}
          </h1>
          <p className="mt-2 break-words text-lg">{p.entity}</p>
        </div>
        <DeadlineStamp deadline={p.offerDeadline} now={now} />
      </div>
      <dl className="my-6 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-6 gap-y-3 border-y-2 border-linea py-4">
        {facts.map(([term, value]) => (
          <div key={term} className="min-w-0">
            <dt className="text-tinta-suave">{term}</dt>
            <dd className="break-words text-lg font-bold">{value}</dd>
          </div>
        ))}
      </dl>
      {!p.isOpen && (
        <p className="mb-3 font-bold">Este proceso ya no recibe ofertas.</p>
      )}
      <p className="max-w-prose whitespace-pre-line break-words text-lg">
        {calmCaps(p.descriptionFull)}
      </p>
      {p.secopUrl && (
        <a
          href={p.secopUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-block py-2 font-bold text-sello underline"
        >
          Ver en SECOP
        </a>
      )}
    </section>
  );
}
