import { readFileSync } from 'node:fs';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DB, type Db } from '../src/db/db.module.js';
import { documentListings, documents, processes } from '../src/db/schema.js';
import { DocumentFetchService } from '../src/documents/document-fetch.service.js';
import { DocumentsRepository } from '../src/documents/documents.repository.js';
import { DOCUMENT_FETCHER } from '../src/documents/documents.module.js';
import { SecopDocumentsClient } from '../src/documents/secop-documents.client.js';
import { EMBEDDER } from '../src/embeddings/embedder.js';
import { LLM } from '../src/llm/llm.js';
import { openTestDb } from './test-db.js';

const ref = {
  id: 'd1',
  name: 'Pliego.pdf',
  extension: 'pdf',
  sizeBytes: 100,
  uploadedAt: new Date('2026-09-03T05:00:00Z'),
  url: 'https://community.secop.gov.co/d1',
};

describe('GET /api/processes/:id (e2e)', () => {
  let db: Db;
  let app: NestExpressApplication;
  let list: ReturnType<typeof vi.fn>;
  let schedule: ReturnType<typeof vi.fn>;

  const boot = async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(db)
      .overrideProvider(EMBEDDER)
      .useValue({ embed: async () => [] })
      .overrideProvider(LLM)
      .useValue(null)
      .overrideProvider(SecopDocumentsClient)
      .useValue({ list })
      .overrideProvider(DOCUMENT_FETCHER)
      .useValue({ schedule })
      // The fixture PDF has little text, so lower the "scanned" threshold.
      .overrideProvider(DocumentFetchService)
      .useValue(new DocumentFetchService(new DocumentsRepository(db), fetch, 1))
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, { trustProxy: false });
    await app.init();
  };

  beforeEach(async () => {
    db = await openTestDb();
    await db.delete(documents);
    await db.delete(documentListings);
    await db.delete(processes);
    await db.insert(processes).values({
      id: 'p1',
      portfolioId: 'CO1.BDOS.1',
      contentKey: 'k',
      entity: 'ENTIDAD',
      description: 'x'.repeat(500),
      modality: 'Mínima cuantía',
      offerDeadline: new Date(Date.now() + 86_400_000),
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
    });
    list = vi.fn(async () => [ref]);
    schedule = vi.fn();
    await boot();
  });
  afterEach(async () => {
    await app.close();
  });

  it('returns the process with its documents', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/processes/p1')
      .expect(200);
    expect(res.body.process).toMatchObject({ id: 'p1', isOpen: true });
    expect(res.body.process.descriptionFull).toHaveLength(500);
    expect(res.body.process.description).toHaveLength(300);
    expect(res.body.documents).toEqual([
      {
        id: 'd1',
        name: 'Pliego.pdf',
        extension: 'pdf',
        sizeBytes: 100,
        uploadedAt: '2026-09-03T05:00:00.000Z',
        url: ref.url,
        source: 'secop',
        status: 'listed',
      },
    ]);
    expect(res.body.documentsListed).toBe(true);
    expect(list).toHaveBeenCalledWith('CO1.BDOS.1', expect.any(Date));
    await vi.waitFor(() => expect(schedule).toHaveBeenCalledWith('CO1.BDOS.1'));
  });

  it('counts open processes whose deadline is ahead', async () => {
    const seed = (id: string, isOpen: boolean, days: number) => ({
      id,
      contentKey: id,
      entity: 'ENTIDAD',
      description: 'x',
      modality: 'Mínima cuantía',
      isOpen,
      offerDeadline: new Date(Date.now() + days * 86_400_000),
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
    });
    await db.delete(processes);
    await db
      .insert(processes)
      .values([seed('a', true, 1), seed('b', true, -1), seed('c', false, 1)]);
    const res = await request(app.getHttpServer())
      .get('/api/processes/open-count')
      .expect(200);
    expect(res.body).toEqual({ open: 1 });
  });

  it('an unknown id is 404', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/processes/nope')
      .expect(404);
    expect(res.body.message).toBe('Proceso no encontrado');
  });

  it('does not call SECOP again within 24 hours', async () => {
    await request(app.getHttpServer()).get('/api/processes/p1').expect(200);
    const res = await request(app.getHttpServer())
      .get('/api/processes/p1')
      .expect(200);
    expect(list).toHaveBeenCalledTimes(1);
    expect(res.body.documents).toHaveLength(1);
  });

  it('a SECOP failure still returns the process', async () => {
    list.mockRejectedValue(new Error('down'));
    const res = await request(app.getHttpServer())
      .get('/api/processes/p1')
      .expect(200);
    expect(res.body.documents).toEqual([]);
    expect(res.body.documentsListed).toBe(false);
    expect(res.body.process.id).toBe('p1');
  });

  it('an empty listing does not call SECOP again within 24 hours', async () => {
    list.mockResolvedValue([]);
    await request(app.getHttpServer()).get('/api/processes/p1').expect(200);
    await request(app.getHttpServer()).get('/api/processes/p1').expect(200);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('a failure is not retried within an hour but is retried after it', async () => {
    list.mockRejectedValue(new Error('down'));
    await request(app.getHttpServer()).get('/api/processes/p1').expect(200);
    await request(app.getHttpServer()).get('/api/processes/p1').expect(200);
    expect(list).toHaveBeenCalledTimes(1);
    await db
      .update(documentListings)
      .set({ failedAt: new Date(Date.now() - 2 * 3_600_000) });
    await request(app.getHttpServer()).get('/api/processes/p1').expect(200);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('concurrent visits share one listing call', async () => {
    let release!: () => void;
    list.mockImplementation(
      () => new Promise((r) => (release = () => r([ref]))),
    );
    const visits = [1, 2, 3].map(() =>
      request(app.getHttpServer())
        .get('/api/processes/p1')
        .then((r) => r),
    );
    await vi.waitFor(() => expect(list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 100));
    release();
    await Promise.all(visits);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('the 51st new process from one IP is not listed but still returns', async () => {
    const rows = Array.from({ length: 51 }, (_, i) => ({
      id: `q${i}`,
      portfolioId: `CO1.Q.${i}`,
      contentKey: `k${i}`,
      entity: 'ENTIDAD',
      description: 'x',
      modality: 'Mínima cuantía',
      offerDeadline: new Date(Date.now() + 86_400_000),
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
    }));
    await db.insert(processes).values(rows);
    for (const r of rows.slice(0, 50))
      await request(app.getHttpServer())
        .get(`/api/processes/${r.id}`)
        .expect(200);
    expect(list).toHaveBeenCalledTimes(50);
    schedule.mockClear();
    const res = await request(app.getHttpServer())
      .get('/api/processes/q50')
      .expect(200);
    expect(res.body.process.id).toBe('q50');
    expect(res.body.documentsListed).toBe(false);
    expect(list).toHaveBeenCalledTimes(50);
    await new Promise((r) => setTimeout(r, 100));
    expect(schedule).not.toHaveBeenCalled();
  });

  it('chat is no-llm without a key', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/processes/p1')
      .expect(200);
    expect(res.body.chat).toBe('no-llm');
  });

  describe('POST /api/processes/:id/documents', () => {
    const A = '11111111-1111-1111-1111-111111111111';
    const B = '22222222-2222-2222-2222-222222222222';
    const fixture = (name: string) =>
      readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
    const upload = (
      buf: Buffer,
      clientId: string | null = A,
      id = 'p1',
      filename = 'pliego.pdf',
    ) =>
      request(app.getHttpServer())
        .post(
          `/api/processes/${id}/documents${clientId ? `?clientId=${clientId}` : ''}`,
        )
        .attach('file', buf, filename);

    it('an uploaded PDF is parsed and listed for that client only', async () => {
      const res = await upload(fixture('two-pages.pdf')).expect(201);
      expect(res.body).toMatchObject({
        name: 'pliego.pdf',
        extension: 'pdf',
        source: 'upload',
        status: 'parsed',
        url: null,
      });
      expect(res.body.id).toMatch(new RegExp(`^upload:[0-9a-f]{64}:${A}$`));
      const mine = await request(app.getHttpServer())
        .get(`/api/processes/p1?clientId=${A}`)
        .expect(200);
      expect(mine.body.documents.map((d: { id: string }) => d.id)).toContain(
        res.body.id,
      );
      for (const url of [
        '/api/processes/p1',
        `/api/processes/p1?clientId=${B}`,
      ]) {
        const other = await request(app.getHttpServer()).get(url).expect(200);
        expect(
          other.body.documents.map((d: { id: string }) => d.id),
        ).not.toContain(res.body.id);
      }
    });

    it('keeps accents in the file name', async () => {
      const res = await upload(
        fixture('two-pages.pdf'),
        A,
        'p1',
        'Invitación.pdf',
      ).expect(201);
      expect(res.body.name).toBe('Invitación.pdf');
    });

    it('a failed upload is read again when re-uploaded', async () => {
      const first = await upload(fixture('two-pages.pdf')).expect(201);
      await db
        .update(documents)
        .set({ status: 'failed' })
        .where(eq(documents.id, first.body.id));
      const second = await upload(fixture('two-pages.pdf')).expect(201);
      expect(second.body.status).toBe('parsed');
    });

    it('a non-PDF upload is 400', async () => {
      const res = await upload(Buffer.from('<html>no</html>')).expect(400);
      expect(res.body.message).toBe('Sube un archivo PDF');
    });

    it('a request without a file is 400', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/processes/p1/documents?clientId=${A}`)
        .expect(400);
      expect(res.body.message).toBe('Sube un archivo PDF');
    });

    it('a 21 MB upload is 413', async () => {
      const big = Buffer.concat([
        Buffer.from('%PDF-'),
        Buffer.alloc(21 * 1024 * 1024),
      ]);
      const res = await upload(big).expect(413);
      expect(res.body.message).toBe('El archivo supera 20 MB');
    });

    it('an upload without clientId is 400', async () => {
      const res = await upload(fixture('two-pages.pdf'), null).expect(400);
      expect(res.body.message).toBe('Falta el identificador del navegador');
    });

    it('an upload to an unknown process is 404', async () => {
      await upload(fixture('two-pages.pdf'), A, 'nope').expect(404);
    });

    const variant = (i: number) =>
      Buffer.concat([fixture('two-pages.pdf'), Buffer.from(`\n% ${i}`)]);

    it('the eleventh upload from one connection in a day is 429', async () => {
      for (let i = 0; i < 10; i++) await upload(variant(i)).expect(201);
      const res = await upload(variant(10)).expect(429);
      expect(res.body.message).toBe(
        'Alcanzaste el límite de 10 archivos por día desde tu conexión',
      );
    });

    it('a repeated file does not use the upload quota', async () => {
      for (let i = 0; i < 10; i++) await upload(variant(i)).expect(201);
      await upload(variant(3)).expect(201);
      await upload(variant(11)).expect(429);
    });

    it('the same file twice is one document', async () => {
      const first = await upload(fixture('two-pages.pdf')).expect(201);
      const second = await upload(fixture('two-pages.pdf')).expect(201);
      expect(second.body.id).toBe(first.body.id);
      const rows = await db
        .select()
        .from(documents)
        .where(eq(documents.source, 'upload'));
      expect(rows).toHaveLength(1);
    });
  });
});
