import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { config } from '../src/config.js';
import { DB, type Db } from '../src/db/db.module.js';
import { matchCache, processes } from '../src/db/schema.js';
import { EMBEDDER } from '../src/embeddings/embedder.js';
import { LLM } from '../src/llm/llm.js';
import { LlmQuota } from '../src/matching/llm-quota.js';
import { MATCH_QUOTA } from '../src/matching/matching.module.js';
import { openTestDb } from './test-db.js';

const unit = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0));
const profile = {
  categoryIds: ['desarrollo-software'],
  description: '',
  departments: [],
  minCop: null,
  maxCop: null,
};
const lines = (text: string) =>
  text
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

/** A fake whose stream yields `first`, then waits; `returned` flips when the consumer closes it. */
function fakeLlm(opts: { hang?: boolean } = {}) {
  const state = { returned: false };
  const streamArray = vi.fn(() => {
    let n = 0;
    let release!: () => void;
    const hung = new Promise<never>((r) => (release = r as () => void));
    const iterator = {
      next: async () => {
        n++;
        if (n === 1)
          return { done: false, value: { id: 'p1', reason: 'Uno.' } };
        if (opts.hang) return hung;
        if (n === 2)
          return { done: false, value: { id: 'p2', reason: 'Dos.' } };
        return { done: true, value: undefined };
      },
      return: async () => {
        state.returned = true;
        release();
        return { done: true, value: undefined };
      },
    };
    return {
      elements: { [Symbol.asyncIterator]: () => iterator },
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
    };
  });
  return { state, llm: { generateObject: vi.fn(), streamArray } };
}

describe('HTTP API (e2e)', () => {
  let db: Db;
  let app: NestExpressApplication;
  let llm: ReturnType<typeof fakeLlm>;

  const boot = async (
    opts: { hang?: boolean; trustProxy?: boolean; quota?: number } = {},
  ) => {
    llm = fakeLlm(opts);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DB)
      .useValue(db)
      .overrideProvider(EMBEDDER)
      .useValue({ embed: async () => [unit] })
      .overrideProvider(LLM)
      .useValue(llm.llm)
      .overrideProvider(MATCH_QUOTA)
      .useValue(new LlmQuota(opts.quota ?? config.llmMatchesPerIpPerDay))
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, { trustProxy: opts.trustProxy ?? false });
    await app.init();
  };

  beforeEach(async () => {
    // app.close() ends the pool (DbModule's shutdown hook), so each test gets its own.
    db = await openTestDb();
    await db.delete(processes);
    await db.delete(matchCache);
    const deadline = new Date(Date.now() + 30 * 86_400_000);
    for (const id of ['p1', 'p2', 'p3'])
      await db.insert(processes).values({
        id,
        contentKey: `key-${id}`,
        entity: 'ENTIDAD',
        description: `desarrollo de software ${id}`,
        modality: 'Mínima cuantía',
        offerDeadline: deadline,
        firstSeenAt: new Date(),
        lastSeenAt: new Date(),
        embedding: unit,
      });
  });
  afterEach(async () => {
    await app.close();
  });

  it('GET /api/categories returns 48 categories', async () => {
    await boot();
    const res = await request(app.getHttpServer())
      .get('/api/categories')
      .expect(200);
    expect(res.body).toHaveLength(48);
    expect(Object.keys(res.body[0]).sort()).toEqual([
      'description',
      'id',
      'name',
    ]);
  });

  it('GET /api/departments returns 33', async () => {
    await boot();
    const res = await request(app.getHttpServer())
      .get('/api/departments')
      .expect(200);
    expect(res.body).toHaveLength(33);
  });

  it('POST /api/matches streams candidates, two matches and done as NDJSON', async () => {
    await boot();
    const res = await request(app.getHttpServer())
      .post('/api/matches')
      .send(profile)
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.setEncoding('utf8');
        r.on('data', (c) => (data += c));
        r.on('end', () => cb(null, data));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe(
      'application/x-ndjson; charset=utf-8',
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const events = lines(res.body as unknown as string);
    expect(events.map((e) => e.type)).toEqual([
      'candidates',
      'match',
      'match',
      'done',
    ]);
    expect(events[0].processes).toHaveLength(3);
    expect(events[3]).toEqual({ type: 'done', degraded: false });
  });

  it('an invalid profile is a 400 with issues', async () => {
    await boot();
    const res = await request(app.getHttpServer())
      .post('/api/matches')
      .send({ ...profile, categoryIds: [] })
      .expect(400);
    expect(res.body.message).toBe('Perfil inválido');
    expect(res.body.issues[0]).toEqual({
      path: 'categoryIds',
      message: expect.any(String),
    });
  });

  it('closing the request aborts the LLM stream', async () => {
    await boot({ hang: true });
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    await new Promise<void>((resolve, reject) => {
      const req = httpRequest(
        {
          port,
          method: 'POST',
          path: '/api/matches',
          headers: { 'Content-Type': 'application/json' },
        },
        (res) => {
          res.once('data', () => {
            res.destroy();
            resolve();
          });
        },
      );
      req.on('error', () => {});
      req.end(JSON.stringify(profile));
      setTimeout(() => reject(new Error('no data')), 5000).unref();
    });
    await vi.waitFor(() => expect(llm.state.returned).toBe(true), {
      timeout: 3000,
      interval: 20,
    });
  });

  it('requests from different IPs have separate quotas', async () => {
    await boot({ trustProxy: true, quota: 1 });
    // Distinct profiles, so the daily match cache never serves the repeat.
    const done = async (ip: string, description: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/matches')
        .set('X-Forwarded-For', ip)
        .send({ ...profile, description })
        .buffer(true)
        .parse((r, cb) => {
          let data = '';
          r.setEncoding('utf8');
          r.on('data', (c) => (data += c));
          r.on('end', () => cb(null, data));
        });
      return lines(res.body as unknown as string).at(-1);
    };
    expect(await done('10.0.0.1', 'uno')).toEqual({
      type: 'done',
      degraded: false,
    });
    expect(await done('10.0.0.1', 'dos')).toEqual({
      type: 'done',
      degraded: true,
      cause: 'rate-limit',
    });
    // Only the hop our one proxy appended counts; a client-supplied entry is ignored.
    expect(await done('10.0.0.9, 10.0.0.1', 'cuatro')).toEqual({
      type: 'done',
      degraded: true,
      cause: 'rate-limit',
    });
    expect(await done('10.0.0.2', 'tres')).toEqual({
      type: 'done',
      degraded: false,
    });
  });
});
