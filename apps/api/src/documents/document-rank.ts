import type { DocumentRow } from './documents.repository.js';

const PLIEGO =
  /pliego|invitaci[oó]n|condiciones|estudios? previos?|t[eé]rminos|anexo t[eé]cnico/i;

/** Pliego-like names first, then newest upload first. Sorts a copy. */
export function rankDocuments(rows: DocumentRow[]): DocumentRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(PLIEGO.test(b.name)) - Number(PLIEGO.test(a.name)) ||
      (b.uploadedAt?.getTime() ?? 0) - (a.uploadedAt?.getTime() ?? 0),
  );
}
