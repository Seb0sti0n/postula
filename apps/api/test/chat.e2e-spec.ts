import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DB, type Db } from '../src/db/db.module.js';
import { documentChunks, documents, processes } from '../src/db/schema.js';
import { EMBEDDER } from '../src/embeddings/embedder.js';
import { LLM } from '../src/llm/llm.js';
import { openTestDb } from './test-db.js';

const llm = {
  streamText: () => ({
    elements: (async function* () {
      yield 'Cinco ';
      yield 'años [1].';
    })(),
    usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
  }),
};
const ask = (app: NestExpressApplication, id: string, body: unknown) =>
  request(app.getHttpServer())
    .post(`/api/processes/${id}/chat`)
    .send(body as object)
    .buffer(true)
    .parse((r, cb) => {
      let data = '';
      r.setEncoding('utf8');
      r.on('data', (c) => (data += c));
      r.on('end', () => cb(null, data));
    });

describe('POST /api/processes/:id/chat (e2e)', () => {
  let db: Db;
  let app: NestExpressApplication;
  beforeEach(async () => {
    db = await openTestDb();
    await db.delete(documents);
    await db.delete(processes);
    await db.insert(processes).values({
      id: 'p1',
      portfolioId: 'P1',
      contentKey: 'k1',
      entity: 'ENTIDAD',
      description: 'Compra de papel',
      modality: 'Mínima cuantía',
      offerDeadline: new Date(Date.now() + 86_400_000),
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
    });
    await db.insert(documents).values({
      id: 'd1',
      portfolioId: 'P1',
      name: 'Pliego.pdf',
      extension: 'pdf',
      source: 'secop',
      url: 'https://x/d1',
      status: 'parsed',
    });
    await db.insert(documentChunks).values({
      documentId: 'd1',
      page: 1,
      ord: 0,
      text: 'Experiencia mínima de cinco años.',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(db)
      .overrideProvider(EMBEDDER)
      .useValue({ embed: async () => [] })
      .overrideProvider(LLM)
      .useValue(llm)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, { trustProxy: false });
    await app.init();
  });
  afterEach(async () => {
    await app.close();
  });

  it('streams a cited answer as NDJSON', async () => {
    const res = await ask(app, 'p1', {
      messages: [{ role: 'user', content: '¿cuánta experiencia piden?' }],
    }).expect(200);
    expect(res.headers['content-type']).toBe(
      'application/x-ndjson; charset=utf-8',
    );
    const events = (res.body as unknown as string)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(events.map((e) => e.type)).toEqual([
      'sources',
      'delta',
      'delta',
      'done',
    ]);
    expect(events[0].sources).toEqual([
      { n: 1, documentName: 'Pliego.pdf', page: 1, url: 'https://x/d1' },
    ]);
    expect(events[3]).toEqual({ type: 'done', degraded: false });
  });

  it('an invalid body is 400 with issues', async () => {
    const res = await ask(app, 'p1', { messages: [] }).expect(400);
    expect(JSON.parse(res.body as unknown as string)).toMatchObject({
      message: 'Pregunta inválida',
      issues: [{ path: 'messages', message: expect.any(String) }],
    });
  });

  it('an unknown process is 404', async () => {
    await ask(app, 'nope', {
      messages: [{ role: 'user', content: 'hola' }],
    }).expect(404);
  });
});
