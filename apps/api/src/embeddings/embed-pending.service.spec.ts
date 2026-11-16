import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, isNotNull } from 'drizzle-orm';
import { openTestDb } from '../../test/test-db.js';
import { AppModule } from '../app.module.js';
import type { Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import { EmbedPendingService } from './embed-pending.service.js';
import type { Embedder } from './embedder.js';

const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');

class FakeEmbedder implements Embedder {
  calls: string[][] = [];
  failOnCall: number | null = null;

  embed(texts: string[]): Promise<number[][]> {
    this.calls.push(texts);
    if (this.calls.length === this.failOnCall) {
      return Promise.reject(new Error('ollama is down'));
    }
    return Promise.resolve(
      texts.map(() => Array.from({ length: 1024 }, () => 0.25)),
    );
  }
}

describe('EmbedPendingService', () => {
  let db: Db;
  let embedder: FakeEmbedder;
  let service: EmbedPendingService;

  const seed = (id: string, description: string, isOpen = true) =>
    db.insert(processes).values({
      id,
      contentKey: id,
      entity: 'ENTIDAD',
      description,
      modality: 'Mínima cuantía',
      offerDeadline: new Date('2026-12-01T15:00:00Z'),
      isOpen,
      firstSeenAt: new Date('2026-11-15T10:00:00Z'),
      lastSeenAt: new Date('2026-11-15T10:00:00Z'),
    });
  const stored = async (id: string) => {
    const [row] = await db.select().from(processes).where(eq(processes.id, id));
    return row;
  };

  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(() => db.$client.end());
  beforeEach(async () => {
    await db.delete(processes);
    embedder = new FakeEmbedder();
    service = new EmbedPendingService(db, embedder);
  });
  afterEach(() => vi.restoreAllMocks());

  it('embeds pending rows and stores the hash', async () => {
    await seed('a', 'Compra de sillas');
    await seed('b', 'Mantenimiento de vehículos');
    await seed('c', 'Suministro de papelería');

    expect(await service.run()).toEqual({ embedded: 3, pending: 0 });

    const b = await stored('b');
    expect(b.embeddedHash).toBe(sha1('Mantenimiento de vehículos'));
    expect(b.embedding).toHaveLength(1024);
    expect(embedder.calls).toEqual([
      [
        'Compra de sillas',
        'Mantenimiento de vehículos',
        'Suministro de papelería',
      ],
    ]);
  });

  it('skips rows whose text has not changed', async () => {
    await seed('a', 'Compra de sillas');
    await service.run();

    expect(await service.run()).toEqual({ embedded: 0, pending: 0 });
    expect(embedder.calls).toHaveLength(1);
  });

  it('re-embeds when the description changes', async () => {
    await seed('a', 'Compra de sillas');
    await seed('b', 'Suministro de papelería');
    await service.run();
    await db
      .update(processes)
      .set({ description: 'Compra de mesas' })
      .where(eq(processes.id, 'a'));

    expect(await service.run()).toEqual({ embedded: 1, pending: 0 });

    expect(embedder.calls[1]).toEqual(['Compra de mesas']);
    expect((await stored('a')).embeddedHash).toBe(sha1('Compra de mesas'));
  });

  it('ignores closed processes', async () => {
    await seed('a', 'Compra de sillas', false);

    expect(await service.run()).toEqual({ embedded: 0, pending: 0 });
    expect((await stored('a')).embedding).toBeNull();
  });

  it('embeds only the first 1000 characters', async () => {
    await seed('a', 'x'.repeat(1000) + 'tail');
    await service.run();
    await db.update(processes).set({ description: 'x'.repeat(1000) + 'other' });

    expect(embedder.calls[0]).toEqual(['x'.repeat(1000)]);
    expect(await service.run()).toEqual({ embedded: 0, pending: 0 });
  });

  it('sends batches of the given size', async () => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) await seed(id, `Proceso ${id}`);

    expect(await service.run(2)).toEqual({ embedded: 5, pending: 0 });
    expect(embedder.calls.map((batch) => batch.length)).toEqual([2, 2, 1]);
  });

  it('leaves rows pending when the embedder throws', async () => {
    const logged = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    for (const id of ['a', 'b', 'c', 'd']) await seed(id, `Proceso ${id}`);
    embedder.failOnCall = 2;

    expect(await service.run(2)).toEqual({ embedded: 2, pending: 2 });

    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('ollama is down'),
    );
    const done = await db
      .select({ id: processes.id })
      .from(processes)
      .where(isNotNull(processes.embeddedHash));
    expect(done.map((row) => row.id).sort()).toEqual(['a', 'b']);

    // The next run picks up exactly what was left.
    expect(await service.run(2)).toEqual({ embedded: 2, pending: 0 });
  });

  it('is provided by the application module', async () => {
    const app = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    expect(app.get(EmbedPendingService)).toBeInstanceOf(EmbedPendingService);

    await app.close();
  });
});
