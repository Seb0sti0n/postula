import { eq } from 'drizzle-orm';
import { openTestDb } from '../../test/test-db.js';
import type { Db } from './db.module.js';
import * as schema from './schema.js';

describe('processes schema', () => {
  let db: Db;

  beforeAll(async () => {
    db = await openTestDb();
  });
  afterAll(() => db.$client.end());

  it('migrates and round-trips a process row', async () => {
    await db.delete(schema.processes);
    const offerDeadline = new Date('2026-11-20T15:00:00.000Z');
    const seenAt = new Date('2026-11-15T10:00:00.000Z');

    await db.insert(schema.processes).values({
      id: 'CO1.REQ.1',
      portfolioId: 'CO1.BDOS.1',
      contentKey: 'key',
      entity: 'ALCALDIA DE PRUEBA',
      description: 'Mantenimiento de vehículos',
      modality: 'Mínima cuantía',
      basePriceCop: 12_500_000_000,
      offerDeadline,
      firstSeenAt: seenAt,
      lastSeenAt: seenAt,
      embedding: Array.from({ length: 1024 }, () => 0.1),
    });

    const [row] = await db
      .select()
      .from(schema.processes)
      .where(eq(schema.processes.id, 'CO1.REQ.1'));

    expect(row.id).toBe('CO1.REQ.1');
    expect(row.portfolioId).toBe('CO1.BDOS.1');
    expect(row.offerDeadline.getTime()).toBe(offerDeadline.getTime());
    expect(row.basePriceCop).toBe(12_500_000_000);
    expect(row.isOpen).toBe(true);
    expect(row.embedding).toHaveLength(1024);
    expect(row.embeddedHash).toBeNull();
  });
});
