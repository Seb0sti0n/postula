import { formatDeadline, formatRelative } from '@/lib/format';

const part = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    ...opts,
  })
    .format(new Date(iso))
    .replace('.', '');

export function DeadlineStamp({
  deadline,
  now,
}: {
  deadline: string;
  now: Date;
}) {
  const relative = formatRelative(deadline, now);
  const urgent = relative === 'hoy' || relative === 'mañana';
  return (
    <div
      role="img"
      aria-label={`${relative === 'cerrado' ? 'Cerró' : 'Cierra'} el ${formatDeadline(deadline)}`}
      data-urgent={urgent}
      className={`inline-grid min-w-22 place-items-center rounded-md border-2 px-2.5 py-2 text-center leading-[1.1] outline outline-1 outline-offset-2 -rotate-3 motion-reduce:rotate-0 ${urgent ? 'text-urgente' : 'text-sello'}`}
    >
      <span aria-hidden className="text-[1.75rem] font-extrabold">
        {part(deadline, { day: 'numeric' })}
      </span>
      <span aria-hidden className="font-bold">
        {part(deadline, { month: 'short' })}
      </span>
      <span aria-hidden className="mt-1 text-sm">
        {relative}
      </span>
    </div>
  );
}
