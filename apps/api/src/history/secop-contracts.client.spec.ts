import { REQUEST_TIMEOUT_MS } from '../documents/secop-documents.client.js';
import { USER_AGENT } from '../secop/secop.client.js';
import {
  COMPETITIVE_METHODS,
  SecopContractsClient,
  historyWindowStart,
} from './secop-contracts.client.js';

const NOW = new Date('2026-12-02T15:00:00Z');

function fakeFetch(responses: unknown[]) {
  const calls: { url: URL; headers: Headers }[] = [];
  const fetchFn = ((input: string | URL, init?: RequestInit) => {
    calls.push({
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
    });
    const next = responses[calls.length - 1];
    return Promise.resolve(
      next instanceof Response ? next : Response.json(next),
    );
  }) as typeof fetch;
  return { fetchFn, calls };
}

describe('SecopContractsClient', () => {
  it('asks the contracts dataset for totals and top winners', async () => {
    const { fetchFn, calls } = fakeFetch([[], []]);
    await new SecopContractsClient(fetchFn, null).summary('704258987', NOW);
    expect(calls.map((c) => c.url.pathname)).toEqual([
      '/resource/jbjy-vk9h.json',
      '/resource/jbjy-vk9h.json',
    ]);
    const [totals, winners] = calls.map((c) => c.url.searchParams);
    for (const p of [totals!, winners!]) {
      const where = p.get('$where')!;
      expect(where).toContain("codigo_entidad='704258987'");
      expect(where).toContain("fecha_de_firma >= '2025-01-01T00:00:00'");
      expect(where).toContain('modalidad_de_contratacion in (');
      for (const m of COMPETITIVE_METHODS) expect(where).toContain(`'${m}'`);
    }
    expect(COMPETITIVE_METHODS).toHaveLength(9);
    expect(totals!.get('$select')).toBe(
      'count(*) as n, sum(case(es_pyme="Si",1,true,0)) as pymes, median(valor_del_contrato) as median',
    );
    expect(winners!.get('$where')).toContain(
      'proveedor_adjudicado IS NOT NULL',
    );
    expect(winners!.get('$where')).toContain(
      "AND proveedor_adjudicado != 'No Definido'",
    );
    expect(totals!.get('$where')).not.toContain('No Definido');
    expect(winners!.get('$select')).toBe(
      'proveedor_adjudicado, es_pyme, count(*) as n, sum(valor_del_contrato) as total',
    );
    expect(winners!.get('$group')).toBe('proveedor_adjudicado, es_pyme');
    expect(winners!.get('$order')).toBe('n DESC, total DESC');
    expect(winners!.get('$limit')).toBe('5');
  });

  it('maps the summary', async () => {
    const { fetchFn } = fakeFetch([
      [{ n: '111', pymes: '92', median: '27000000' }],
      [
        {
          proveedor_adjudicado: 'TRAESCAR SAS',
          es_pyme: 'Si',
          n: '5',
          total: '344899465',
        },
        { proveedor_adjudicado: 'X', es_pyme: 'No', n: '3', total: '1.5' },
      ],
    ]);
    expect(
      await new SecopContractsClient(fetchFn, null).summary('1', NOW),
    ).toEqual({
      since: '2025-01-01',
      contracts: 111,
      pymeContracts: 92,
      medianCop: 27000000,
      topWinners: [
        {
          name: 'TRAESCAR SAS',
          isPyme: true,
          contracts: 5,
          totalCop: 344899465,
        },
        { name: 'X', isPyme: false, contracts: 3, totalCop: 2 },
      ],
    });
  });

  it('an entity with no contracts has a null median', async () => {
    const { fetchFn } = fakeFetch([[{ n: '0', pymes: '0' }], []]);
    expect(
      await new SecopContractsClient(fetchFn, null).summary('1', NOW),
    ).toMatchObject({
      contracts: 0,
      pymeContracts: 0,
      medianCop: null,
      topWinners: [],
    });
  });

  it('the window starts on January 1 of the previous Bogota year', () => {
    expect(historyWindowStart(new Date('2027-01-01T03:00:00Z'))).toBe(
      '2025-01-01',
    );
    expect(historyWindowStart(new Date('2027-01-01T06:00:00Z'))).toBe(
      '2026-01-01',
    );
  });

  it('escapes a quote in the entity code', async () => {
    const { fetchFn, calls } = fakeFetch([[], []]);
    await new SecopContractsClient(fetchFn, null).summary("a'b", NOW);
    expect(calls[0]!.url.searchParams.get('$where')).toContain(
      "codigo_entidad='a''b'",
    );
  });

  it('sends the honest user agent, the app token and the 8 s timeout', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const { fetchFn, calls } = fakeFetch([[], []]);
    await new SecopContractsClient(fetchFn, 'tok').summary('1', NOW);
    expect(calls[0]!.headers.get('User-Agent')).toBe(USER_AGENT);
    expect(calls[0]!.headers.get('X-App-Token')).toBe('tok');
    expect(spy).toHaveBeenCalledWith(REQUEST_TIMEOUT_MS);
    spy.mockRestore();
  });

  it('throws on a non-2xx answer', async () => {
    const { fetchFn } = fakeFetch([new Response('boom', { status: 503 }), []]);
    await expect(
      new SecopContractsClient(fetchFn, null).summary('1', NOW),
    ).rejects.toThrow(/503/);
  });

  it('throws when the body is not a list', async () => {
    const { fetchFn } = fakeFetch([{ error: true }, []]);
    await expect(
      new SecopContractsClient(fetchFn, null).summary('1', NOW),
    ).rejects.toThrow(/not a list/);
  });
});
