import { config } from '../config.js';
import { bogotaNowFloating, parseBogota } from '../secop/normalize.js';
import { USER_AGENT } from '../secop/secop.client.js';

const BASE_URL = 'https://www.datos.gov.co/resource/';
// The page waits for the listing, so a slow datos.gov.co must fail fast.
export const REQUEST_TIMEOUT_MS = 8_000;

/** SECOP splits its documents by upload year, one dataset each. */
const DATASET_BY_YEAR: Record<number, string> = {
  2026: 'dmgg-8hin',
  2025: 'h4m3-b4e2',
  2024: 'nbae-kzan',
};

export type DocumentRef = {
  id: string;
  name: string;
  extension: string;
  sizeBytes: number | null;
  uploadedAt: Date | null;
  url: string;
};

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** Lists a process's files from SECOP's open-data documents datasets. */
export class SecopDocumentsClient {
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly appToken: string | null = config.socrataAppToken,
  ) {}

  /** Throws on a network error, a non-2xx response or a body that is not a list. */
  async list(portfolioId: string, now: Date): Promise<DocumentRef[]> {
    const year = Number(bogotaNowFloating(now).slice(0, 4));
    const refs: DocumentRef[] = [];
    // SECOP sometimes lists one file twice under different ids: same name, size and upload time.
    const seen = new Set<string>();
    for (const dataset of [year, year - 1].flatMap(
      (y) => DATASET_BY_YEAR[y] ?? [],
    )) {
      for (const row of await this.getRows(dataset, portfolioId)) {
        const ref = toRef(row);
        if (!ref) continue;
        const key = JSON.stringify([
          ref.name,
          ref.sizeBytes,
          ref.uploadedAt?.getTime(),
        ]);
        if (seen.has(key)) continue;
        seen.add(key);
        refs.push(ref);
      }
    }
    return refs;
  }

  private async getRows(
    dataset: string,
    portfolioId: string,
  ): Promise<Record<string, unknown>[]> {
    const url = new URL(`${BASE_URL}${dataset}.json`);
    url.searchParams.set(
      '$where',
      `proceso='${portfolioId.replaceAll("'", "''")}'`,
    );
    url.searchParams.set('$limit', '500');
    url.searchParams.set('$order', 'fecha_carga DESC');
    const response = await this.fetchFn(url, {
      headers: {
        'User-Agent': USER_AGENT,
        ...(this.appToken ? { 'X-App-Token': this.appToken } : {}),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = (await response.text()).slice(0, 300);
      throw new Error(
        `SECOP documents request failed with ${response.status} on ${dataset}: ${body}`,
      );
    }
    const rows: unknown = await response.json();
    if (!Array.isArray(rows))
      throw new Error(
        `SECOP documents response for ${dataset} is not a list of rows`,
      );
    return rows as Record<string, unknown>[];
  }
}

function toRef(row: Record<string, unknown>): DocumentRef | null {
  const id = str(row.id_documento);
  const link = row.url_descarga_documento;
  const url = str(
    typeof link === 'object' && link !== null
      ? (link as { url?: unknown }).url
      : link,
  );
  if (!id || !url) {
    console.warn(
      `Skipping a SECOP document row without id or url (id=${id ?? 'none'})`,
    );
    return null;
  }
  const name = str(row.nombre_archivo) ?? id;
  const size = Number(row.tamanno_archivo);
  const uploaded = str(row.fecha_carga)
    ? parseBogota(String(row.fecha_carga))
    : null;
  return {
    id,
    name,
    extension: (
      str(row.extensi_n) ??
      name.split('.').at(-1) ??
      ''
    ).toLowerCase(),
    sizeBytes:
      Number.isFinite(size) && row.tamanno_archivo != null ? size : null,
    uploadedAt: uploaded && !Number.isNaN(uploaded.getTime()) ? uploaded : null,
    url,
  };
}
