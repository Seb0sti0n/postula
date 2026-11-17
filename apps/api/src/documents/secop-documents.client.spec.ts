import { USER_AGENT } from '../secop/secop.client.js';
import {
  REQUEST_TIMEOUT_MS,
  SecopDocumentsClient,
} from './secop-documents.client.js';

const NOW = new Date('2026-11-16T15:00:00Z');
const row = {
  id_documento: '855919653',
  proceso: 'CO1.BDOS.10799838',
  nombre_archivo: '07-2 INVITACION AL PROCESO CODINCO.pdf',
  tamanno_archivo: '1030384',
  extensi_n: 'PDF',
  fecha_carga: '2026-09-03T00:00:00.000',
  url_descarga_documento: {
    url: 'https://community.secop.gov.co/x?DocumentId=855919653',
  },
};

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

describe('SecopDocumentsClient', () => {
  it("queries this year's and last year's datasets by portfolio id", async () => {
    const { fetchFn, calls } = fakeFetch([[], []]);
    await new SecopDocumentsClient(fetchFn, null).list('CO1.BDOS.1', NOW);
    expect(calls.map((c) => c.url.pathname)).toEqual([
      '/resource/dmgg-8hin.json',
      '/resource/h4m3-b4e2.json',
    ]);
    expect(calls[0]!.url.searchParams.get('$where')).toBe(
      "proceso='CO1.BDOS.1'",
    );
    expect(calls[0]!.url.searchParams.get('$limit')).toBe('500');
    expect(calls[0]!.url.searchParams.get('$order')).toBe('fecha_carga DESC');
  });

  it('each request has an 8 s timeout', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const { fetchFn } = fakeFetch([[], []]);
    await new SecopDocumentsClient(fetchFn, null).list('x', NOW);
    expect(REQUEST_TIMEOUT_MS).toBe(8000);
    expect(spy).toHaveBeenCalledWith(8000);
    spy.mockRestore();
  });

  it('escapes a quote in the portfolio id', async () => {
    const { fetchFn, calls } = fakeFetch([[], []]);
    await new SecopDocumentsClient(fetchFn, null).list("a'b", NOW);
    expect(calls[0]!.url.searchParams.get('$where')).toBe("proceso='a''b'");
  });

  it('maps a row to a DocumentRef', async () => {
    const { fetchFn } = fakeFetch([[row, { nombre_archivo: 'sin id' }], []]);
    const refs = await new SecopDocumentsClient(fetchFn, null).list('x', NOW);
    expect(refs).toEqual([
      {
        id: '855919653',
        name: '07-2 INVITACION AL PROCESO CODINCO.pdf',
        extension: 'pdf',
        sizeBytes: 1030384,
        uploadedAt: new Date('2026-09-03T05:00:00Z'),
        url: row.url_descarga_documento.url,
      },
    ]);
  });

  it('keeps one copy of a file SECOP lists twice under different ids', async () => {
    const copy = { ...row, id_documento: '999' };
    const other = { ...row, id_documento: '1000', tamanno_archivo: '42' };
    const { fetchFn } = fakeFetch([[row, copy, other], []]);
    const refs = await new SecopDocumentsClient(fetchFn, null).list('x', NOW);
    expect(refs.map((r) => r.id)).toEqual(['855919653', '1000']);
  });

  it('sends the honest user agent and the app token', async () => {
    const { fetchFn, calls } = fakeFetch([[], []]);
    await new SecopDocumentsClient(fetchFn, 'tok').list('x', NOW);
    expect(calls[0]!.headers.get('User-Agent')).toBe(USER_AGENT);
    expect(calls[0]!.headers.get('X-App-Token')).toBe('tok');
  });

  it('throws on a non-2xx answer', async () => {
    const { fetchFn } = fakeFetch([new Response('boom', { status: 503 })]);
    await expect(
      new SecopDocumentsClient(fetchFn, null).list('x', NOW),
    ).rejects.toThrow(/503/);
  });
});
