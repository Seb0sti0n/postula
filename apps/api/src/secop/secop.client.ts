import { config } from '../config.js';
import { bogotaNowFloating } from './normalize.js';

const BASE_URL = 'https://www.datos.gov.co/resource/';
const PROCESSES_DATASET = 'p6dx-8zbt';

/** Sent on every request to SECOP and datos.gov.co. Never impersonate a browser. */
export const USER_AGENT = 'Postula/0.1 (+https://github.com/Seb0sti0n/postula)';

/** Large Socrata queries can hang for minutes; give up instead of blocking the sync. */
const REQUEST_TIMEOUT_MS = 120_000;

const SELECT = [
  'id_del_proceso',
  'id_del_portafolio',
  'entidad',
  'codigo_entidad',
  'departamento_entidad',
  'ciudad_entidad',
  'nombre_del_procedimiento',
  'descripci_n_del_procedimiento',
  'modalidad_de_contratacion',
  'precio_base',
  'fecha_de_recepcion_de',
  'urlproceso',
  'codigo_principal_de_categoria',
].join(',');

/** Contracting methods a company cannot bid on (owner decision, 2026-11-16). */
const NOT_BIDDABLE = [
  'Contratación directa',
  // Direct contracting where the entity collects offers, often only from invited suppliers.
  'Contratación Directa (con ofertas)',
  'Solicitud de información a los Proveedores',
  // The State sells its own assets: the company would buy, not sell.
  'Enajenación de bienes con subasta',
  'Enajenación de bienes con sobre cerrado',
];

/** Thin wrapper over the Socrata SODA API for the SECOP II processes dataset. */
export class SecopClient {
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly pageSize = 1000,
    private readonly appToken: string | null = config.socrataAppToken,
  ) {}

  /**
   * Yields every process that is open for bids at `now`, one raw page at a time.
   * Throws on a network error, a non-2xx response or a body that is not a list.
   */
  async *fetchBiddable(
    now: Date = new Date(),
  ): AsyncGenerator<Record<string, unknown>[]> {
    const where = [
      "estado_de_apertura_del_proceso='Abierto'",
      `fecha_de_recepcion_de > '${bogotaNowFloating(now)}'`,
      `modalidad_de_contratacion not in (${NOT_BIDDABLE.map((m) => `'${m}'`).join(', ')})`,
    ].join(' AND ');

    for (let offset = 0; ; offset += this.pageSize) {
      const page = await this.getPage(where, offset);
      if (page.length > 0) yield page;
      if (page.length < this.pageSize) return;
    }
  }

  private async getPage(
    where: string,
    offset: number,
  ): Promise<Record<string, unknown>[]> {
    const url = new URL(`${BASE_URL}${PROCESSES_DATASET}.json`);
    url.searchParams.set('$select', SELECT);
    url.searchParams.set('$where', where);
    url.searchParams.set('$order', 'id_del_proceso');
    url.searchParams.set('$limit', String(this.pageSize));
    url.searchParams.set('$offset', String(offset));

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
        `SECOP request failed with ${response.status} at offset ${offset}: ${body}`,
      );
    }
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) {
      throw new Error(
        `SECOP response at offset ${offset} is not a list of rows`,
      );
    }
    return rows as Record<string, unknown>[];
  }
}
