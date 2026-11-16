import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import {
  ProcessesRepository,
  type SearchFilters,
} from './processes.repository.js';

const NOW = new Date('2026-11-30T00:00:00Z');
const open: SearchFilters = {
  now: NOW,
  departments: [],
  minCop: null,
  maxCop: null,
};

const unit = (axis: number) =>
  Array.from({ length: 1024 }, (_, i) => (i === axis ? 1 : 0));

describe('ProcessesRepository search', () => {
  let db: Db;
  let repo: ProcessesRepository;

  const seed = (
    id: string,
    description: string,
    extra: Partial<typeof processes.$inferInsert> = {},
  ) =>
    db.insert(processes).values({
      id,
      contentKey: `key-${id}`,
      entity: 'ENTIDAD',
      description,
      modality: 'Mínima cuantía',
      offerDeadline: new Date('2026-12-01T15:00:00Z'),
      firstSeenAt: new Date('2026-11-15T10:00:00Z'),
      lastSeenAt: new Date('2026-11-15T10:00:00Z'),
      ...extra,
    });
  const ids = (hits: { id: string }[]) => hits.map((h) => h.id);

  beforeAll(async () => {
    db = await openTestDb();
    repo = new ProcessesRepository(db);
  });
  afterAll(() => db.$client.end());
  beforeEach(async () => {
    await db.delete(processes);
  });

  describe('keywordSearch', () => {
    it('finds a process by a phrase in its description', async () => {
      await seed('a', 'Compra de papelería para oficinas');
      await seed('b', 'Mantenimiento de ascensores');
      const hits = await repo.keywordSearch(['compra de papelería'], open, 10);
      expect(ids(hits)).toEqual(['a']);
      expect(hits[0]).toMatchObject({ contentKey: 'key-a' });
      expect(typeof hits[0].score).toBe('number');
    });

    it('matches accented and unaccented spellings', async () => {
      await seed('a', 'ADQUISICION DE VEHICULOS');
      const hits = await repo.keywordSearch(
        ['adquisición de vehículos'],
        open,
        10,
      );
      expect(ids(hits)).toEqual(['a']);
    });

    it('matches singular and plural', async () => {
      await seed('a', 'construcciones');
      expect(ids(await repo.keywordSearch(['construcción'], open, 10))).toEqual(
        ['a'],
      );
    });

    it('ranks a row matching more terms first', async () => {
      await seed('one', 'suministro de papelería');
      await seed('two', 'suministro de papelería y tóner para impresoras');
      const hits = await repo.keywordSearch(
        ['papelería', 'tóner', 'impresoras'],
        open,
        10,
      );
      expect(ids(hits)).toEqual(['two', 'one']);
      expect(hits[0].score).toBeGreaterThan(hits[1].score);
    });

    it('survives punctuation and operators in terms', async () => {
      await seed('a', 'redes 5G');
      const hits = await repo.keywordSearch(
        ['C&A (S.A.S) |', 'redes: 5G!', "a'b", '\\'],
        open,
        10,
      );
      expect(ids(hits)).toEqual(['a']);
    });

    it('returns nothing for terms with no searchable words', async () => {
      await seed('a', 'compra de la papelería');
      expect(await repo.keywordSearch([], open, 10)).toEqual([]);
      expect(await repo.keywordSearch(['   '], open, 10)).toEqual([]);
      expect(await repo.keywordSearch(['de la y'], open, 10)).toEqual([]);
      expect(
        await repo.keywordSearch(['de la y', 'papelería'], open, 10),
      ).toHaveLength(1);
    });

    it('only returns processes whose deadline is after now', async () => {
      await seed('a', 'papelería');
      expect(ids(await repo.keywordSearch(['papelería'], open, 10))).toEqual([
        'a',
      ]);
      const late = { ...open, now: new Date('2026-12-02T00:00:00Z') };
      expect(await repo.keywordSearch(['papelería'], late, 10)).toEqual([]);
    });

    it('excludes a deadline exactly equal to now', async () => {
      await seed('a', 'papelería', { offerDeadline: NOW });
      expect(await repo.keywordSearch(['papelería'], open, 10)).toEqual([]);
    });

    it('includes a price exactly equal to minCop and maxCop', async () => {
      await seed('lo', 'papelería', { basePriceCop: 100 });
      await seed('hi', 'papelería', { basePriceCop: 1000 });
      await seed('under', 'papelería', { basePriceCop: 99 });
      const hits = await repo.keywordSearch(
        ['papelería'],
        { ...open, minCop: 100, maxCop: 1000 },
        10,
      );
      expect(ids(hits).sort()).toEqual(['hi', 'lo']);
    });

    it('ignores closed processes', async () => {
      await seed('a', 'papelería', { isOpen: false });
      expect(await repo.keywordSearch(['papelería'], open, 10)).toEqual([]);
    });

    it('keeps rows with unknown price or department when filtering', async () => {
      await seed('ant', 'papelería', {
        department: 'Antioquia',
        basePriceCop: 50_000_000,
      });
      await seed('nodep', 'papelería', { basePriceCop: 50_000_000 });
      await seed('noprice', 'papelería', { department: 'Antioquia' });
      await seed('meta', 'papelería', {
        department: 'Meta',
        basePriceCop: 50_000_000,
      });
      await seed('big', 'papelería', {
        department: 'Antioquia',
        basePriceCop: 500_000_000,
      });
      const hits = await repo.keywordSearch(
        ['papelería'],
        { ...open, departments: ['Antioquia'], maxCop: 100_000_000 },
        10,
      );
      expect(ids(hits).sort()).toEqual(['ant', 'nodep', 'noprice']);
    });

    it('keyword search finds rows that have no embedding', async () => {
      await seed('a', 'papelería');
      expect(ids(await repo.keywordSearch(['papelería'], open, 10))).toEqual([
        'a',
      ]);
    });
  });

  describe('embeddingSearch', () => {
    it('orders by cosine similarity and skips rows without an embedding', async () => {
      await seed('x', 'x', { embedding: unit(0) });
      await seed('y', 'y', { embedding: unit(1) });
      await seed('xy', 'xy', {
        embedding: unit(0).map((v, i) => (i < 2 ? 1 : v)),
      });
      await seed('none', 'none');
      const hits = await repo.embeddingSearch(unit(0), open, 10);
      expect(ids(hits)).toEqual(['x', 'xy', 'y']);
      expect(hits[0].score).toBeCloseTo(1);
      expect(hits[2].score).toBeCloseTo(0);
      expect(await repo.embeddingSearch(unit(0), open, 1)).toHaveLength(1);
    });
  });

  describe('embeddingSearch filters', () => {
    it('applies department and price filters, keeping unknowns and boundaries', async () => {
      const row = (id: string, extra = {}) =>
        seed(id, id, { embedding: unit(0), ...extra });
      await row('ok', { department: 'Antioquia', basePriceCop: 100 });
      await row('nodep', { basePriceCop: 500 });
      await row('noprice', { department: 'Antioquia' });
      await row('other', { department: 'Meta', basePriceCop: 500 });
      await row('cheap', { department: 'Antioquia', basePriceCop: 99 });
      await row('dear', { department: 'Antioquia', basePriceCop: 1001 });
      const hits = await repo.embeddingSearch(
        unit(0),
        { ...open, departments: ['Antioquia'], minCop: 100, maxCop: 1000 },
        10,
      );
      expect(ids(hits).sort()).toEqual(['nodep', 'noprice', 'ok']);
    });

    it('excludes a deadline exactly equal to now', async () => {
      await seed('a', 'a', { embedding: unit(0), offerDeadline: NOW });
      expect(await repo.embeddingSearch(unit(0), open, 10)).toEqual([]);
    });
  });

  describe('findByIds', () => {
    it('keeps the requested order and omits unknown ids', async () => {
      await seed('a', 'a');
      await seed('b', 'b');
      await seed('c', 'c');
      const rows = await repo.findByIds(['c', 'zzz', 'a']);
      expect(rows.map((r) => r.id)).toEqual(['c', 'a']);
      expect(await repo.findByIds([])).toEqual([]);
    });

    it('returns each id once even when the input repeats it', async () => {
      await seed('a', 'a');
      await seed('b', 'b');
      const rows = await repo.findByIds(['b', 'a', 'b', 'a']);
      expect(rows.map((r) => r.id)).toEqual(['b', 'a']);
    });

    it('leaves out the embedding and search columns', async () => {
      await seed('a', 'a', { embedding: unit(0) });
      const [row] = await repo.findByIds(['a']);
      expect(row).not.toHaveProperty('embedding');
      expect(row).not.toHaveProperty('embeddedHash');
      expect(row).not.toHaveProperty('search');
      expect(row).toMatchObject({ id: 'a', description: 'a' });
    });
  });
});
