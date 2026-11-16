import type { ProcessRecord } from '../processes/processes.repository.js';

// Text shared by the re-rank and judge prompts. Prompts are cache keys: keep it stable.

/** `$1.234.567`: dot thousands, no decimals. Not toLocaleString, whose output varies with Node's ICU build. */
export function formatCopPlain(n: number): string {
  const rounded = Math.round(n);
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `${rounded < 0 ? '-' : ''}$${digits}`;
}

// Public text must not be able to close the <process> or <excerpt> delimiter.
export const defang = (text: string) =>
  text.replaceAll('<', '‹').replaceAll('>', '›');

/** One process inside `<process>` delimiters, its description cut to `descriptionChars`. */
export function processBlock(
  p: ProcessRecord,
  descriptionChars: number,
): string {
  const price =
    p.basePriceCop === null
      ? 'no indicado'
      : `${formatCopPlain(p.basePriceCop)} COP`;
  return [
    '<process>',
    defang(`id: ${p.id}`),
    defang(`Entity: ${p.entity}`),
    defang(`Reference: ${p.reference ?? '-'}`),
    defang(`Contracting method: ${p.modality}`),
    `Base price: ${price}`,
    defang(
      `Description: ${Array.from(p.description).slice(0, descriptionChars).join('')}`,
    ),
    '</process>',
  ].join('\n');
}

/** One numbered document excerpt inside `<excerpt>` delimiters. */
export function excerptBlock(
  n: number,
  documentName: string,
  page: number,
  text: string,
): string {
  return [
    `<excerpt n="${n}" document="${defang(documentName).replaceAll('"', "'")}" page="${page}">`,
    defang(text),
    '</excerpt>',
  ].join('\n');
}
