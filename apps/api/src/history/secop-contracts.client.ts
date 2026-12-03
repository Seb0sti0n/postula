import { config } from '../config.js';
import { REQUEST_TIMEOUT_MS } from '../documents/secop-documents.client.js';
import { bogotaNowFloating } from '../secop/normalize.js';
import { USER_AGENT } from '../secop/secop.client.js';

const URL_BASE = 'https://www.datos.gov.co/resource/jbjy-vk9h.json';

/** Methods where suppliers compete; direct awards say nothing about winning odds. */
export const COMPETITIVE_METHODS: readonly string[] = [
  'Mínima cuantía',
  'Selección Abreviada de Menor Cuantía',
  'Selección abreviada subasta inversa',
  'Concurso de méritos abierto',
  'Licitación pública',
  'Licitación pública Obra Publica',
  'Contratación régimen especial (con ofertas)',
  'Licitación Pública Acuerdo Marco de Precios',
  'Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes',
];

export type EntityHistory = {
  since: string;
  contracts: number;
  pymeContracts: number;
  medianCop: number | null;
  topWinners: {
    name: string;
    isPyme: boolean;
    contracts: number;
    totalCop: number;
  }[];
};

/** January 1 of the previous Bogota year. */
export function historyWindowStart(now: Date): string {
  return `${Number(bogotaNowFloating(now).slice(0, 4)) - 1}-01-01`;
}

const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** Summarizes an entity's competitive contracts from SECOP II's contracts dataset. */
export class SecopContractsClient {
  constructor(
    private readonly fetchFn: typeof fetch = fetch,
    private readonly appToken: string | null = config.socrataAppToken,
  ) {}

  /** Throws on a network error, a non-2xx response or a body that is not a list. */
  async summary(entityCode: string, now: Date): Promise<EntityHistory> {
    const since = historyWindowStart(now);
    const where = [
      `codigo_entidad=${quote(entityCode)}`,
      `fecha_de_firma >= '${since}T00:00:00'`,
      `modalidad_de_contratacion in (${COMPETITIVE_METHODS.map(quote).join(', ')})`,
    ];
    const [totals, winners] = await Promise.all([
      this.getRows({
        $where: where.join(' AND '),
        $select:
          'count(*) as n, sum(case(es_pyme="Si",1,true,0)) as pymes, median(valor_del_contrato) as median',
      }),
      this.getRows({
        $where: [
          ...where,
          'proveedor_adjudicado IS NOT NULL',
          "proveedor_adjudicado != 'No Definido'",
        ].join(' AND '),
        $select:
          'proveedor_adjudicado, es_pyme, count(*) as n, sum(valor_del_contrato) as total',
        $group: 'proveedor_adjudicado, es_pyme',
        $order: 'n DESC, total DESC',
        $limit: '5',
      }),
    ]);
    const t = totals[0] ?? {};
    const median = t.median == null ? NaN : Number(t.median);
    return {
      since,
      contracts: Number(t.n) || 0,
      pymeContracts: Number(t.pymes) || 0,
      medianCop: Number.isFinite(median) ? Math.round(median) : null,
      topWinners: winners.map((w) => ({
        name: String(w.proveedor_adjudicado),
        isPyme: w.es_pyme === 'Si',
        contracts: Number(w.n) || 0,
        totalCop: Math.round(Number(w.total) || 0),
      })),
    };
  }

  private async getRows(
    params: Record<string, string>,
  ): Promise<Record<string, unknown>[]> {
    const url = new URL(URL_BASE);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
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
        `SECOP contracts request failed with ${response.status}: ${body}`,
      );
    }
    const rows: unknown = await response.json();
    if (!Array.isArray(rows))
      throw new Error('SECOP contracts response is not a list of rows');
    return rows as Record<string, unknown>[];
  }
}
