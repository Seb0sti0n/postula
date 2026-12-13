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

/** SECOP cuts the reference at 200 characters; past that the description is the readable title. */
const SECOP_REFERENCE_LIMIT = 200;
const SMALL_WORDS = new Set(
  'a al con de del e el en es ha han hay la las le les lo los mas más ni no o para por que se ser son sin su sus u un una uso y ya año mes red ley vía via sur gas luz dos qué'.split(
    ' ',
  ),
);
// shortcut: a fixed list of common public-sector acronyms of 4+ letters; grow it when a title reads wrong.
const ACRONYMS = new Set(
  'ACPM ICBF SENA DIAN UAESP INVIAS SECOP IDRD INPEC DANE IDEAM'.split(' '),
);

/** Sentence case for SECOP's all-caps text; mixed-case text is returned as is. */
export function calmCaps(text: string): string {
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (!letters || letters !== letters.toUpperCase()) return text;
  return text
    .replace(/\p{L}+/gu, (w) =>
      ACRONYMS.has(w) || (w.length <= 3 && !SMALL_WORDS.has(w.toLowerCase()))
        ? w
        : w.toLowerCase(),
    )
    .replace(
      /(^[^\p{L}]*|[.!?]\s+)(\p{L})/gu,
      (_, pre, c) => pre + c.toUpperCase(),
    );
}

/** A readable title: the whole reference or the description, with SECOP's all-caps calmed to sentence case. */
export function processTitle(p: {
  reference: string | null;
  description: string;
}): string {
  const text =
    p.reference && p.reference.length < SECOP_REFERENCE_LIMIT
      ? p.reference
      : p.description || (p.reference ?? '');
  return calmCaps(text);
}
