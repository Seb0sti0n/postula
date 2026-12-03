import { createHash } from 'node:crypto';

export type ProcessRow = {
  id: string;
  portfolioId: string | null;
  contentKey: string;
  entity: string;
  entityCode: string | null;
  department: string | null;
  city: string | null;
  reference: string | null;
  description: string;
  modality: string;
  basePriceCop: number | null;
  offerDeadline: Date;
  secopUrl: string | null;
  unspscCode: string | null;
};

// Colombia is UTC-5 all year (no daylight saving time), so fixed arithmetic is exact.
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;

/** Reads a Socrata floating timestamp (`2026-11-13T00:00:00.000`, Colombian local time). */
export function parseBogota(floating: string): Date {
  return new Date(Date.parse(`${floating}Z`) + BOGOTA_OFFSET_MS);
}

/** The current Colombian local time as `YYYY-MM-DDTHH:mm:ss`, for SoQL filters. */
export function bogotaNowFloating(now: Date = new Date()): string {
  return new Date(now.getTime() - BOGOTA_OFFSET_MS).toISOString().slice(0, 19);
}

/** Lowercase, accents stripped, whitespace collapsed. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Equal for the same notice published under several process ids. */
export function contentKey(
  entity: string,
  description: string,
  deadline: Date,
): string {
  return createHash('sha1')
    .update(
      `${normalizeText(entity)}|${normalizeText(description)}|${deadline.toISOString()}`,
    )
    .digest('hex');
}

/** A trimmed string, or null for anything missing, blank or SECOP's "No Definido". */
function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // Postgres text cannot store NUL; one such character would fail the whole batch.
  const trimmed = value.replaceAll('\u0000', '').trim();
  return trimmed === '' || trimmed === 'No Definido' ? null : trimmed;
}

/**
 * Turns one raw Socrata row into a ProcessRow. Returns null, never throws, when a
 * field the product cannot work without is missing: id, entity, description,
 * contracting method or offer deadline.
 */
export function normalizeProcess(
  raw: Record<string, unknown>,
): ProcessRow | null {
  const id = text(raw.id_del_proceso);
  const entity = text(raw.entidad);
  const description = text(raw.descripci_n_del_procedimiento);
  const modality = text(raw.modalidad_de_contratacion);
  const deadline = text(raw.fecha_de_recepcion_de);
  if (!id || !entity || !description || !modality || !deadline) return null;

  const offerDeadline = parseBogota(deadline);
  if (Number.isNaN(offerDeadline.getTime())) return null;

  // Socrata returns the URL column as { url }, but tolerate a plain string.
  const url = raw.urlproceso;
  const price = Number(raw.precio_base);
  const unspscCode = text(raw.codigo_principal_de_categoria);

  return {
    id,
    portfolioId: text(raw.id_del_portafolio),
    contentKey: contentKey(entity, description, offerDeadline),
    entity,
    entityCode: text(raw.codigo_entidad),
    department: text(raw.departamento_entidad),
    city: text(raw.ciudad_entidad),
    reference: text(raw.nombre_del_procedimiento),
    description,
    modality,
    basePriceCop:
      price > 0 && Number.isSafeInteger(Math.round(price))
        ? Math.round(price)
        : null,
    offerDeadline,
    secopUrl: text(
      typeof url === 'object' && url !== null
        ? (url as { url?: unknown }).url
        : url,
    ),
    unspscCode: unspscCode === 'UNSPECIFIED' ? null : unspscCode,
  };
}
