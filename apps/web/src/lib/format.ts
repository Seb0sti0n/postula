const TZ = 'America/Bogota';

const cop = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});

export const formatCop = (n: number | null): string =>
  n === null ? 'Sin presupuesto publicado' : cop.format(n);

export const formatDeadline = (iso: string): string =>
  new Intl.DateTimeFormat('es-CO', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));

/** Bogota calendar day as a UTC day number (en-CA formats as YYYY-MM-DD). */
const bogotaDay = (d: Date): number => {
  const [y, m, day] = new Intl.DateTimeFormat('en-CA', { timeZone: TZ })
    .format(d)
    .split('-')
    .map(Number);
  return Date.UTC(y!, m! - 1, day!) / 86_400_000;
};

export function formatRelative(iso: string, now: Date): string {
  const days = bogotaDay(new Date(iso)) - bogotaDay(now);
  if (days < 0) return 'cerrado';
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  return `en ${days} días`;
}
