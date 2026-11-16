import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DB, type Db } from '../src/db/db.module.js';
import { documentListings, documents, processes } from '../src/db/schema.js';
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
    expect(list).toHaveBeenCalledWith('CO1.BDOS.1', expect.any(Date));
    await vi.waitFor(() => expect(schedule).toHaveBeenCalledWith('CO1.BDOS.1'));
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

  it('chat is no-llm without a key', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/processes/p1')
      .expect(200);
    expect(res.body.chat).toBe('no-llm');
  });
});
