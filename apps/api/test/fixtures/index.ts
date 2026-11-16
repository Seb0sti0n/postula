import { readFileSync } from 'node:fs';

/**
 * Eight raw rows as the Socrata API returns them, fetched from `p6dx-8zbt` on 2026-11-15.
 * Rows are real except for these edits, made to cover the odd shapes seen in the dataset:
 *
 * - CO1.REQ.5891839: `precio_base` removed
 * - CO1.REQ.5892740: `urlproceso` removed
 * - CO1.REQ.5893388: description blanked (the only invalid row)
 * - CO1.REQ.5852979: a copy of CO1.REQ.5852978 under another id
 *
 * Unedited: CO1.REQ.343221 has `precio_base` "0", CO1.REQ.5892290 has category
 * UNSPECIFIED, CO1.REQ.5874644 has city "No Definido".
 */
export const processesPage = JSON.parse(
  readFileSync(new URL('./processes-page.json', import.meta.url), 'utf8'),
) as Record<string, unknown>[];

export const VALID_ROWS = 7;
export const INVALID_ROWS = 1;

export function rawProcess(id: string): Record<string, unknown> {
  const row = processesPage.find((r) => r.id_del_proceso === id);
  if (!row) throw new Error(`No fixture row ${id}`);
  return row;
}
