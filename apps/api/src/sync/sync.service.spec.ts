import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import {
  INVALID_ROWS,
  processesPage,
  rawProcess,
  VALID_ROWS,
} from '../../test/fixtures/index.js';
import { openTestDb } from '../../test/test-db.js';
import { AppModule } from '../app.module.js';
import type { Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import type { SecopClient } from '../secop/secop.client.js';
import { SyncService } from './sync.service.js';

type RawPage = Record<string, unknown>[];

/** A SecopClient that yields the given pages, throwing where an Error is given. */
function fakeSecop(...pages: (RawPage | Error)[]): SecopClient {
  return {
    async *fetchBiddable() {
      for (const page of pages) {
        if (page instanceof Error) throw page;
        yield await Promise.resolve(page);
      }
    },
  } as unknown as SecopClient;
}

const A = rawProcess('CO1.REQ.5852978');
const B = rawProcess('CO1.REQ.5874644');
const RUN_1 = new Date('2026-11-15T10:00:00Z');
const RUN_2 = new Date('2026-11-16T10:00:00Z');

describe('SyncService', () => {
  let db: Db;

  const sync = (now: Date, ...pages: (RawPage | Error)[]) =>
    new SyncService(fakeSecop(...pages), new ProcessesRepository(db)).runSync(
      now,
    );
  const stored = async (raw: Record<string, unknown>) => {
    const [row] = await db
      .select()
      .from(processes)
      .where(eq(processes.id, raw.id_del_proceso as string));
    return row;
  };

  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(() => db.$client.end());
  beforeEach(() => db.delete(processes));

  it('stores normalized rows and counts skips', async () => {
    const report = await sync(RUN_1, processesPage);

    expect(report).toMatchObject({
      fetched: VALID_ROWS + INVALID_ROWS,
      stored: VALID_ROWS,
      skipped: INVALID_ROWS,
      closed: 0,
      startedAt: RUN_1,
    });
    expect(report.finishedAt).toBeInstanceOf(Date);
    expect(await db.$count(processes)).toBe(VALID_ROWS);
    expect(await stored(A)).toMatchObject({
      portfolioId: 'CO1.BDOS.5652938',
      basePriceCop: 81539243,
      offerDeadline: new Date('2024-03-12T14:00:00.000Z'),
      isOpen: true,
      firstSeenAt: RUN_1,
      lastSeenAt: RUN_1,
      embedding: null,
    });
  });

  it('same id twice in one run is stored once', async () => {
    const later = { ...A, descripci_n_del_procedimiento: 'Later copy' };

    const report = await sync(RUN_1, [A], [later]);

    expect(report).toMatchObject({ fetched: 2, stored: 1, skipped: 0 });
    expect(await db.$count(processes)).toBe(1);
    expect((await stored(A)).description).toBe('Later copy');
  });

  it('stores more rows than fit in one batch', async () => {
    const page = Array.from({ length: 501 }, (_, i) => ({
      ...A,
      id_del_proceso: `CO1.REQ.${i}`,
    }));

    const report = await sync(RUN_1, page);

    expect(report.stored).toBe(501);
    expect(await db.$count(processes)).toBe(501);
  });

  it('closes processes that disappeared', async () => {
    await sync(RUN_1, [A, B]);

    const report = await sync(RUN_2, [A]);

    expect(report.closed).toBe(1);
    expect(await stored(B)).toMatchObject({ isOpen: false, lastSeenAt: RUN_1 });
    expect(await stored(A)).toMatchObject({
      isOpen: true,
      firstSeenAt: RUN_1,
      lastSeenAt: RUN_2,
    });
  });

  it('reopens a closed process that is listed again', async () => {
    await sync(RUN_1, [A, B]);
    await sync(RUN_2, [A]);

    const report = await sync(new Date('2026-11-17T10:00:00Z'), [A, B]);

    expect(report.closed).toBe(0);
    expect((await stored(B)).isOpen).toBe(true);
  });

  it('does not close anything when a page fails', async () => {
    await sync(RUN_1, [A, B]);

    await expect(
      sync(RUN_2, [A], new Error('SECOP request failed with 500')),
    ).rejects.toThrow('500');

    expect((await stored(B)).isOpen).toBe(true);
    expect((await stored(A)).lastSeenAt).toEqual(RUN_1);
  });

  it('does not close anything when the source returns no processes', async () => {
    await sync(RUN_1, [A, B]);

    await expect(sync(RUN_2)).rejects.toThrow(/no biddable processes/i);

    expect((await stored(A)).isOpen).toBe(true);
    expect((await stored(B)).isOpen).toBe(true);
  });

  describe('when the source lists fewer than half of the open processes', () => {
    const until = (raw: Record<string, unknown>, deadline: string) => ({
      ...raw,
      fecha_de_recepcion_de: deadline,
    });
    // Deadlines in Bogota time: A to D stay biddable past RUN_2, E expires before it.
    const [a, b, c, d] = [
      A,
      B,
      rawProcess('CO1.REQ.5891839'),
      rawProcess('CO1.REQ.5892290'),
    ].map((raw) => until(raw, '2026-12-01T10:00:00.000'));
    const e = until(rawProcess('CO1.REQ.5892740'), '2026-11-15T12:00:00.000');

    it('keeps unexpired processes open and says the source looked truncated', async () => {
      const first = await sync(RUN_1, [a, b, c, d]);

      const report = await sync(RUN_2, [a]);

      expect(first.sourceTruncated).toBe(false);
      expect(report).toMatchObject({
        stored: 1,
        closed: 0,
        sourceTruncated: true,
      });
      for (const raw of [b, c, d])
        expect((await stored(raw)).isOpen).toBe(true);
      expect((await stored(a)).lastSeenAt).toEqual(RUN_2);
    });

    it('still closes processes whose deadline has passed', async () => {
      await sync(RUN_1, [a, b, c, d, e]);

      const report = await sync(RUN_2, [a]);

      expect(report).toMatchObject({ closed: 1, sourceTruncated: true });
      expect((await stored(e)).isOpen).toBe(false);
      expect((await stored(b)).isOpen).toBe(true);
    });
  });

  it('re-sync keeps an existing embedding', async () => {
    await sync(RUN_1, [A]);
    const embedding = Array.from({ length: 1024 }, () => 0.5);
    await db.update(processes).set({ embedding, embeddedHash: 'hash-of-a' });

    await sync(RUN_2, [A]);

    expect(await stored(A)).toMatchObject({
      embedding,
      embeddedHash: 'hash-of-a',
      lastSeenAt: RUN_2,
    });
  });

  it('updates fields that changed at the source', async () => {
    await sync(RUN_1, [A]);

    await sync(RUN_2, [{ ...A, precio_base: '90000000', entidad: 'NUEVA' }]);

    expect(await stored(A)).toMatchObject({
      basePriceCop: 90000000,
      entity: 'NUEVA',
    });
  });

  it('is provided by the application module', async () => {
    const app = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    expect(app.get(SyncService)).toBeInstanceOf(SyncService);

    await app.close();
  });
});
