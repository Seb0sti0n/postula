import { SecopClient } from './secop.client.js';

type Call = { url: URL; headers: Headers; signal: AbortSignal | null };

/** A fetch that answers each call with the next canned page (or Response). */
function fakeFetch(responses: (unknown[] | Response | Error)[]) {
  const calls: Call[] = [];
  const fetchFn = ((input: string | URL, init?: RequestInit) => {
    calls.push({
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
      signal: init?.signal ?? null,
    });
    const next = responses[calls.length - 1];
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(
      next instanceof Response ? next : Response.json(next),
    );
  }) as typeof fetch;
  return { fetchFn, calls };
}

async function collect<T>(pages: AsyncGenerator<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const page of pages) all.push(page);
  return all;
}

const row = (id: string) => ({ id_del_proceso: id });
const NOW = new Date('2026-11-13T03:00:00Z');

describe('SecopClient.fetchBiddable', () => {
  it('sends the biddable filter and honest headers', async () => {
    const { fetchFn, calls } = fakeFetch([[row('a')]]);

    await collect(
      new SecopClient(fetchFn, 1000, 'my-token').fetchBiddable(NOW),
    );

    const { url, headers } = calls[0];
    expect(url.origin + url.pathname).toBe(
      'https://www.datos.gov.co/resource/p6dx-8zbt.json',
    );
    const where = url.searchParams.get('$where');
    expect(where).toContain("estado_de_apertura_del_proceso='Abierto'");
    expect(where).toContain("fecha_de_recepcion_de > '2026-11-12T22:00:00'");
    expect(where).toContain("'Contratación directa'");
    expect(where).toContain("'Solicitud de información a los Proveedores'");
    expect(where).toContain("'Contratación Directa (con ofertas)'");
    expect(where).toContain("'Enajenación de bienes con subasta'");
    expect(where).toContain("'Enajenación de bienes con sobre cerrado'");
    expect(url.searchParams.get('$order')).toBe('id_del_proceso');
    expect(url.searchParams.get('$limit')).toBe('1000');
    expect(url.searchParams.get('$select')).toContain('id_del_portafolio');
    expect(headers.get('User-Agent')).toBe(
      'Postula/0.1 (+https://github.com/Seb0sti0n/postula)',
    );
    expect(headers.get('User-Agent')).not.toMatch(/Mozilla|Chrome|Safari/);
    expect(headers.get('X-App-Token')).toBe('my-token');
  });

  it('sends no app token header when there is no token', async () => {
    const { fetchFn, calls } = fakeFetch([[row('a')]]);

    await collect(new SecopClient(fetchFn, 1000, null).fetchBiddable(NOW));

    expect(calls[0].headers.has('X-App-Token')).toBe(false);
  });

  it('pages until a short page', async () => {
    const { fetchFn, calls } = fakeFetch([
      [row('a'), row('b')],
      [row('c'), row('d')],
      [row('e')],
    ]);

    const pages = await collect(
      new SecopClient(fetchFn, 2, null).fetchBiddable(NOW),
    );

    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
    expect(calls.map((c) => c.url.searchParams.get('$offset'))).toEqual([
      '0',
      '2',
      '4',
    ]);
  });

  it('stops when a page is exactly full and the next is empty', async () => {
    const { fetchFn, calls } = fakeFetch([
      [row('a'), row('b')],
      [row('c'), row('d')],
      [],
    ]);

    const pages = await collect(
      new SecopClient(fetchFn, 2, null).fetchBiddable(NOW),
    );

    expect(pages).toHaveLength(2);
    expect(calls).toHaveLength(3);
  });

  it('throws on HTTP error', async () => {
    const { fetchFn } = fakeFetch([
      [row('a'), row('b')],
      new Response('upstream exploded', { status: 500 }),
    ]);
    const pages = new SecopClient(fetchFn, 2, null).fetchBiddable(NOW);

    expect((await pages.next()).value).toHaveLength(2);
    await expect(pages.next()).rejects.toThrow(/500.*upstream exploded/);
  });

  it('throws on network error', async () => {
    const { fetchFn } = fakeFetch([new TypeError('fetch failed')]);

    await expect(
      collect(new SecopClient(fetchFn, 2, null).fetchBiddable(NOW)),
    ).rejects.toThrow('fetch failed');
  });

  it('throws when the body is not a list of rows', async () => {
    const { fetchFn } = fakeFetch([
      Response.json({ error: true, message: 'query timed out' }),
    ]);

    await expect(
      collect(new SecopClient(fetchFn, 2, null).fetchBiddable(NOW)),
    ).rejects.toThrow(/rows/);
  });

  it('gives every request a timeout', async () => {
    const { fetchFn, calls } = fakeFetch([[row('a')]]);

    await collect(new SecopClient(fetchFn, 2, null).fetchBiddable(NOW));

    expect(calls[0].signal).toBeInstanceOf(AbortSignal);
  });
});
