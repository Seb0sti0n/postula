import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import type { ProcessRow } from '../secop/normalize.js';
import { ProcessesRepository } from './processes.repository.js';

describe('ProcessesRepository upsertMany', () => {
  let db: Db;
  let repo: ProcessesRepository;

  const row = (entityCode: string | null): ProcessRow => ({
    id: 'P1',
    portfolioId: null,
    contentKey: 'key-P1',
    entity: 'ENTIDAD',
    entityCode,
    department: null,
    city: null,
    reference: null,
    description: 'Compra de sillas',
    modality: 'Mínima cuantía',
    basePriceCop: null,
    offerDeadline: new Date('2026-12-01T15:00:00Z'),
    secopUrl: null,
    unspscCode: null,
  });

  beforeAll(async () => {
    db = await openTestDb();
    repo = new ProcessesRepository(db);
  });
  afterAll(() => db.$client.end());
  beforeEach(async () => {
    await db.delete(processes);
  });

  it('a re-synced process gains its entity code', async () => {
    const seenAt = new Date('2026-11-30T00:00:00Z');
    await repo.upsertMany([row(null)], seenAt);
    await repo.upsertMany([row('700103013')], seenAt);

    expect((await repo.findById('P1'))?.entityCode).toBe('700103013');
  });
});
