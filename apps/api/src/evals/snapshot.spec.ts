import {
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc } from 'drizzle-orm';
import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import { freezeSnapshot, loadSnapshot } from './snapshot.js';

const now = new Date('2026-11-15T12:00:00Z');
const vector = (seed: number) =>
  Array.from({ length: 1024 }, (_, i) => Math.sin(seed * (i + 1)));

describe('snapshot', () => {
  let db: Db;
  let dir: string;

  const seed = (
    id: string,
    over: Partial<typeof processes.$inferInsert> = {},
  ) => ({
    id,
    portfolioId: `P-${id}`,
    contentKey: `key-${id}`,
    entity: 'ENTIDAD ÑU',
    department: 'Bogotá D.C.',
    city: 'Bogotá',
    reference: `REF-${id}`,
    description: `Suministro de papelería ${id}`,
    modality: 'Mínima cuantía',
    basePriceCop: 1_500_000,
    offerDeadline: new Date('2026-12-01T15:00:00Z'),
    secopUrl: `https://example.test/${id}`,
    entityCode: `code-${id}`,
    unspscCode: '44121600',
    isOpen: true,
    firstSeenAt: new Date('2026-11-01T10:00:00Z'),
    lastSeenAt: new Date('2026-11-14T10:00:00Z'),
    embedding: vector(Number(id.replace(/\D/g, '')) || 1),
    embeddedHash: `hash-${id}`,
    ...over,
  });

  beforeAll(async () => {
    db = await openTestDb();
  });
  beforeEach(async () => {
    await db.delete(processes);
    dir = mkdtempSync(join(tmpdir(), 'snapshot-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  afterAll(() => db.$client.end());

  it('round-trips rows including the embedding', async () => {
    const rows = [seed('A1'), seed('A2', { basePriceCop: null }), seed('A3')];
    await db.insert(processes).values(rows);

    expect(await freezeSnapshot(db, dir, now)).toEqual({ count: 3 });
    await db.delete(processes);
    const loaded = await loadSnapshot(db, dir);
    expect(loaded.count).toBe(3);

    const back = await db.select().from(processes).orderBy(asc(processes.id));
    expect(back).toHaveLength(3);
    back.forEach((row, i) => {
      const { embedding, firstSeenAt, lastSeenAt, search, ...rest } = row;
      const {
        embedding: want,
        firstSeenAt: _f,
        lastSeenAt: _l,
        ...wantRest
      } = rows[i];
      expect(rest).toEqual(wantRest);
      expect(firstSeenAt).toEqual(loaded.frozenAt);
      expect(lastSeenAt).toEqual(loaded.frozenAt);
      expect(search).toContain('papel');
      expect(embedding).toHaveLength(1024);
      embedding!.forEach((v, j) => expect(v).toBeCloseTo(want![j], 6));
    });
  });

  it('skips closed and expired rows', async () => {
    await db
      .insert(processes)
      .values([
        seed('A1'),
        seed('A2', { isOpen: false }),
        seed('A3', { offerDeadline: new Date('2026-11-01T00:00:00Z') }),
        seed('A4', { offerDeadline: now }),
      ]);
    expect(await freezeSnapshot(db, dir, now)).toEqual({ count: 1 });
  });

  it('throws when an open row has no embedding', async () => {
    await db
      .insert(processes)
      .values([seed('A1'), seed('A2', { embedding: null })]);
    await expect(freezeSnapshot(db, dir, now)).rejects.toThrow(/embedding/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('load throws when the row count differs from meta.count', async () => {
    await db.insert(processes).values([seed('A1'), seed('A2')]);
    await freezeSnapshot(db, dir, now);
    const metaFile = join(dir, 'meta.json');
    const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
    writeFileSync(metaFile, JSON.stringify({ ...meta, count: 3 }));
    await expect(loadSnapshot(db, dir)).rejects.toThrow(/2.*3|3.*2/);
  });

  it('load replaces what was in the table', async () => {
    await db.insert(processes).values(seed('A1'));
    await freezeSnapshot(db, dir, now);
    await db.insert(processes).values(seed('OLD'));
    await loadSnapshot(db, dir);
    const ids = (await db.select().from(processes)).map((r) => r.id);
    expect(ids).toEqual(['A1']);
  });

  it.each([
    ['malformed JSON', '{nope'],
    ['an invalid frozenAt', JSON.stringify({ frozenAt: 'ayer', count: 1 })],
    [
      'a negative count',
      JSON.stringify({ frozenAt: now.toISOString(), count: -1 }),
    ],
    [
      'a fractional count',
      JSON.stringify({ frozenAt: now.toISOString(), count: 1.5 }),
    ],
  ])('load throws naming meta.json for %s', async (_, text) => {
    await db.insert(processes).values(seed('A1'));
    await freezeSnapshot(db, dir, now);
    writeFileSync(join(dir, 'meta.json'), text);
    await expect(loadSnapshot(db, dir)).rejects.toThrow(/meta\.json/);
  });
});
