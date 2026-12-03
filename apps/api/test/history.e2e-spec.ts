import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DB, type Db } from '../src/db/db.module.js';
import { entityHistories, processes } from '../src/db/schema.js';
import { SecopContractsClient } from '../src/history/secop-contracts.client.js';
import { EMBEDDER } from '../src/embeddings/embedder.js';
import { LLM } from '../src/llm/llm.js';
import { HISTORY_QUOTA, LlmQuota } from '../src/matching/llm-quota.js';
import { openTestDb } from './test-db.js';

const history = {
  since: '2025-01-01',
  contracts: 12,
  pymeContracts: 5,
  medianCop: 30_000_000,
  topWinners: [
    { name: 'ACME', isPyme: true, contracts: 3, totalCop: 9_000_000 },
  ],
};
const old = { ...history, contracts: 99 };
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

describe('GET /api/processes/:id/history (e2e)', () => {
  let db: Db;
  let app: NestExpressApplication;
  let summary: ReturnType<typeof vi.fn>;
  let quota: LlmQuota;

  const seed = (id: string, entityCode: string | null) =>
    db.insert(processes).values({
      id,
      portfolioId: `CO1.BDOS.${id}`,
      contentKey: id,
      entity: 'ENTIDAD',
      entityCode,
      description: 'x'.repeat(500),
      modality: 'Mínima cuantía',
      offerDeadline: new Date(Date.now() + 86_400_000),
      firstSeenAt: new Date(),
      lastSeenAt: new Date(),
    });
  const get = (id = 'p1') =>
    request(app.getHttpServer()).get(`/api/processes/${id}/history`);

  beforeEach(async () => {
    db = await openTestDb();
    await db.delete(entityHistories);
    await db.delete(processes);
    await seed('p1', '704258987');
    summary = vi.fn(async () => history);
    quota = new LlmQuota(50);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(db)
      .overrideProvider(EMBEDDER)
      .useValue({ embed: async () => [] })
      .overrideProvider(LLM)
      .useValue(null)
      .overrideProvider(SecopContractsClient)
      .useValue({ summary })
      .overrideProvider(HISTORY_QUOTA)
      .useValue(quota)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, { trustProxy: false });
    await app.init();
  });
  afterEach(async () => {
    await app.close();
  });

  it("returns the entity's summary", async () => {
    const res = await get().expect(200);
    expect(res.body).toEqual({ status: 'ok', history });
    expect(summary).toHaveBeenCalledWith('704258987', expect.any(Date));
  });

  it('serves the cached summary within 24 hours', async () => {
    await get();
    const res = await get();
    expect(res.body.status).toBe('ok');
    expect(summary).toHaveBeenCalledTimes(1);
  });

  it('refreshes after 24 hours', async () => {
    await get();
    await db.update(entityHistories).set({ fetchedAt: hoursAgo(25) });
    await get();
    expect(summary).toHaveBeenCalledTimes(2);
  });

  it('a failure with nothing cached is unavailable and is not retried within an hour', async () => {
    summary.mockRejectedValue(new Error('down'));
    const res = await get().expect(200);
    expect(res.body).toEqual({ status: 'unavailable', history: null });
    await get();
    expect(summary).toHaveBeenCalledTimes(1);
    await db
      .update(entityHistories)
      .set({ failedAt: new Date(Date.now() - 61 * 60_000) });
    await get();
    expect(summary).toHaveBeenCalledTimes(2);
  });

  it('a failed refresh keeps serving the old summary', async () => {
    await db
      .insert(entityHistories)
      .values({
        entityCode: '704258987',
        summary: old,
        fetchedAt: hoursAgo(25),
      });
    summary.mockRejectedValue(new Error('down'));
    const res = await get();
    expect(res.body).toEqual({ status: 'ok', history: old });
    const [row] = await db
      .select()
      .from(entityHistories)
      .where(eq(entityHistories.entityCode, '704258987'));
    expect(row.summary).toEqual(old);
    expect(row.failedAt).not.toBeNull();
  });

  it('a spent quota keeps serving the stored summary', async () => {
    await db
      .insert(entityHistories)
      .values({
        entityCode: '704258987',
        summary: old,
        fetchedAt: hoursAgo(25),
      });
    vi.spyOn(quota, 'tryTake').mockReturnValue(false);
    const res = await get();
    expect(res.body).toEqual({ status: 'ok', history: old });
    expect(summary).not.toHaveBeenCalled();
  });

  it('the 51st new entity from one connection is not looked up but a cached one still is', async () => {
    for (let i = 0; i < 51; i++) await seed(`q${i}`, `E${i}`);
    for (let i = 0; i < 50; i++) await get(`q${i}`).expect(200);
    expect(summary).toHaveBeenCalledTimes(50);
    const res = await get('q50');
    expect(res.body).toEqual({ status: 'unavailable', history: null });
    expect(summary).toHaveBeenCalledTimes(50);
    expect((await get('q0')).body.status).toBe('ok');
  });

  it('concurrent lookups share one call', async () => {
    const take = vi.spyOn(quota, 'tryTake');
    await Promise.all([get(), get()]);
    expect(summary).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('a process without an entity code is no-code', async () => {
    await seed('p2', null);
    const res = await get('p2');
    expect(res.body).toEqual({ status: 'no-code', history: null });
    expect(summary).not.toHaveBeenCalled();
  });

  it('an unknown process is 404', async () => {
    const res = await get('nope').expect(404);
    expect(res.body.message).toBe('Proceso no encontrado');
  });
});
