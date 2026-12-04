import { readFileSync } from 'node:fs';
import { documents, documentChunks } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/db.module.js';
import { openTestDb } from '../../test/test-db.js';
import { USER_AGENT } from '../secop/secop.client.js';
import { DocumentsRepository } from './documents.repository.js';
import {
  DocumentFetchService,
  pickDocuments,
} from './document-fetch.service.js';

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url)),
  );

const ref = (id: string, extra: Partial<Record<string, unknown>> = {}) => ({
  id,
  name: `${id}.pdf`,
  extension: 'pdf',
  sizeBytes: 10,
  uploadedAt: new Date('2026-09-03T05:00:00Z'),
  url: `https://secop.test/${id}`,
  ...extra,
});

const pdfResponse = (bytes: Uint8Array) => new Response(bytes as BodyInit);

describe('DocumentFetchService', () => {
  let db: Db;
  let repo: DocumentsRepository;
  beforeAll(async () => {
    db = await openTestDb();
    repo = new DocumentsRepository(db);
  });
  beforeEach(async () => {
    await db.delete(documents);
  });
  afterAll(async () => {
    await db.$client.end();
  });

  const statusOf = async (id: string) =>
    (await db.select().from(documents).where(eq(documents.id, id)))[0];

  it('parses a listed PDF and stores its chunks', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    const fetchFn = vi.fn(async () => pdfResponse(fixture('two-pages.pdf')));
    // the fixture is shorter than the real threshold
    const service = new DocumentFetchService(repo, fetchFn as never, 10);
    service.schedule('P1');
    await service.idle();
    const parsed = await statusOf('d1');
    expect(parsed.status).toBe('parsed');
    expect(parsed.pages).toBe(2);
    const chunks = await db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.documentId, 'd1'));
    expect(chunks.map((c) => c.page).sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it('an HTML answer marks the document failed', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    const fetchFn = vi.fn(
      async () => new Response('<html>login</html>', { status: 200 }),
    );
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    const row = await statusOf('d1');
    expect(row.status).toBe('failed');
    expect(row.error).toBeTruthy();
  });

  it('a 403 marks the documents blocked and stops asking SECOP', async () => {
    await repo.upsertListed('P1', [ref('d1'), ref('d2'), ref('d3')]);
    const fetchFn = vi.fn(
      async () => new Response('Azure WAF', { status: 403 }),
    );
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    for (const id of ['d1', 'd2', 'd3'])
      expect((await statusOf(id)).status).toBe('blocked');
  });

  it('blocked documents are tried again after an hour', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response('Azure WAF', { status: 403 }))
      .mockResolvedValue(pdfResponse(fixture('two-pages.pdf')));
    const service = new DocumentFetchService(repo, fetchFn as never, 10);
    service.schedule('P1');
    await service.idle();
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const later = Date.now() + 61 * 60 * 1000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    service.schedule('P1');
    await service.idle();
    vi.restoreAllMocks();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect((await statusOf('d1')).status).toBe('parsed');
  });

  it('a scanned PDF is no-text', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    expect((await statusOf('d1')).status).toBe('no-text');
    expect(await db.select().from(documentChunks)).toHaveLength(0);
  });

  it('a body over 25 MB is too-large', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    const big = new Uint8Array(25 * 1024 * 1024 + 1);
    const fetchFn = vi.fn(async () => pdfResponse(big));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    expect((await statusOf('d1')).status).toBe('too-large');
  });

  it('picks the pliego before other PDFs and at most 8', async () => {
    const refs = Array.from({ length: 10 }, (_, i) =>
      ref(`d${i}`, {
        name: `anexo${i}.pdf`,
        uploadedAt: new Date(Date.UTC(2026, 8, 1 + i)),
      }),
    );
    refs.push(
      ref('pliego', {
        name: 'Pliego de condiciones.pdf',
        uploadedAt: new Date('2020-01-01'),
      }),
    );
    await repo.upsertListed('P1', refs);
    const fetchFn = vi.fn(async (_url: string) => new Response('x'));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    const rows = await repo.listForProcess('P1', null);
    const touched = rows.filter(
      (r) => r.status !== 'listed' && r.status !== 'skipped',
    );
    expect(touched).toHaveLength(8);
    expect(touched.map((r) => r.id)).toContain('pliego');
    expect(fetchFn.mock.calls[0]![0]).toBe('https://secop.test/pliego');
    expect(fetchFn).toHaveBeenCalledTimes(8);
  });

  it('two schedules for the same process download each document once', async () => {
    await repo.upsertListed('P1', [ref('d1'), ref('d2')]);
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('two schedules download each document once when some are skipped', async () => {
    await repo.upsertListed(
      'P1',
      Array.from({ length: 10 }, (_, i) => ref(`d${i}`)),
    );
    // Both visits read the rows before either queues anything.
    let reads = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const gated = Object.create(repo, {
      listForProcess: {
        value: async (id: string, clientId: string | null) => {
          const rows = await repo.listForProcess(id, clientId);
          if (++reads === 2) open();
          await gate;
          return rows;
        },
      },
    }) as DocumentsRepository;
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const service = new DocumentFetchService(gated, fetchFn as never);
    service.schedule('P1');
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(8);
  });

  it('downloads run one at a time', async () => {
    await repo.upsertListed('P1', [ref('d1'), ref('d2')]);
    await repo.upsertListed('P2', [ref('d3')]);
    let active = 0;
    let peak = 0;
    const fetchFn = vi.fn(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return pdfResponse(fixture('no-text.pdf'));
    });
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    service.schedule('P2');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(peak).toBe(1);
  });

  it('sends the honest user agent', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    const init = (fetchFn.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.headers).toEqual({ 'User-Agent': USER_AGENT });
  });

  it('never reads more than 8 PDFs per process across visits', async () => {
    await repo.upsertListed(
      'P1',
      Array.from({ length: 12 }, (_, i) => ref(`d${i}`)),
    );
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(8);
  });

  it('stops at 60 MB in total across visits', async () => {
    const mb = 1024 * 1024;
    await repo.upsertListed(
      'P1',
      Array.from({ length: 6 }, (_, i) => ref(`d${i}`, { sizeBytes: 20 * mb })),
    );
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  const row = (id: string, over: Record<string, unknown> = {}) =>
    ({
      id,
      portfolioId: 'P1',
      name: `${id}.pdf`,
      extension: 'pdf',
      sizeBytes: 10,
      uploadedAt: new Date(),
      url: 'u',
      source: 'secop',
      clientId: null,
      status: 'listed',
      pages: null,
      error: null,
      listedAt: new Date(),
      ...over,
    }) as never as Parameters<typeof pickDocuments>[0][number];

  it('pickDocuments stops at 8 PDFs and skips the ones over 60 MB total', () => {
    const many = Array.from({ length: 10 }, (_, i) => row(`d${i}`));
    expect(pickDocuments(many)).toHaveLength(8);
    const mb = 1024 * 1024;
    const big = Array.from({ length: 4 }, (_, i) =>
      row(`b${i}`, { sizeBytes: 20 * mb }),
    );
    expect(pickDocuments(big)).toHaveLength(3);
    // a skipped row is not "handled": it does not eat the cap
    const skipped = [
      ...Array.from({ length: 5 }, (_, i) =>
        row(`s${i}`, { status: 'skipped' }),
      ),
      ...Array.from({ length: 8 }, (_, i) => row(`d${i}`)),
    ];
    expect(pickDocuments(skipped)).toHaveLength(8);
  });

  it('PDFs left out by the caps become skipped, not listed forever', async () => {
    await repo.upsertListed(
      'P1',
      Array.from({ length: 10 }, (_, i) => ref(`d${i}`)),
    );
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const service = new DocumentFetchService(repo, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    const rows = await repo.listForProcess('P1', null);
    expect(rows.filter((r) => r.status === 'skipped')).toHaveLength(2);
    expect(rows.filter((r) => r.status === 'listed')).toHaveLength(0);
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(8);
  });

  it('an upload is read while a download is still pending', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    await repo.addUpload({
      id: 'upload:y:c',
      portfolioId: 'P1',
      name: 'u.pdf',
      sizeBytes: 1,
      clientId: 'c',
    });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const fetchFn = vi.fn(async () => {
      await held;
      return pdfResponse(fixture('no-text.pdf'));
    });
    const service = new DocumentFetchService(repo, fetchFn as never, 10);
    service.schedule('P1');
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalled());
    expect(
      await service.ingestQueued('upload:y:c', fixture('two-pages.pdf')),
    ).toBe('parsed');
    release();
    await service.idle();
  });

  it('resets stranded pending rows on start', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    await repo.setStatus('d1', 'pending');
    await new DocumentFetchService(repo).onModuleInit();
    expect((await statusOf('d1')).status).toBe('listed');
  });

  it('a stranded upload is failed on start, not listed', async () => {
    await repo.addUpload({
      id: 'upload:z:c',
      portfolioId: 'P1',
      name: 'u.pdf',
      sizeBytes: 1,
      clientId: 'c',
    });
    await new DocumentFetchService(repo).onModuleInit();
    expect((await statusOf('upload:z:c')).status).toBe('failed');
  });

  it('releases ids when marking pending fails', async () => {
    await repo.upsertListed('P1', [ref('d1')]);
    const fetchFn = vi.fn(async () => pdfResponse(fixture('no-text.pdf')));
    const failing = Object.create(repo) as DocumentsRepository;
    failing.setStatus = vi.fn().mockRejectedValueOnce(new Error('db down'));
    const service = new DocumentFetchService(failing, fetchFn as never);
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).not.toHaveBeenCalled();
    service.schedule('P1');
    await service.idle();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
