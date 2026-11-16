import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import type { Embedder } from '../embeddings/embedder.js';
import { ProcessesRepository } from '../processes/processes.repository.js';
import type { CompanyProfile } from './profile.js';
import { MatchingService } from './matching.service.js';

const NOW = new Date('2026-11-30T00:00:00Z');
const unit = (axis: number) =>
  Array.from({ length: 1024 }, (_, i) => (i === axis ? 1 : 0));
const profile: CompanyProfile = {
  categoryIds: ['desarrollo-software'],
  description: 'zorgblat',
  departments: [],
  minCop: null,
  maxCop: null,
};

describe('MatchingService', () => {
  let db: Db;
  let repo: ProcessesRepository;
  let embed: ReturnType<typeof vi.fn>;
  let service: MatchingService;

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
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  beforeAll(async () => {
    db = await openTestDb();
    repo = new ProcessesRepository(db);
  });
  afterAll(() => db.$client.end());
  beforeEach(async () => {
    await db.delete(processes);
    embed = vi.fn(async () => [unit(0)]);
    service = new MatchingService(repo, { embed } as Embedder);
  });

  it('hybrid returns keyword-only and embedding-only hits', async () => {
    await seed('kw', 'zorgblat especial');
    await seed('em', 'otra cosa distinta', { embedding: unit(0) });
    const out = await service.retrieve(profile, { now: NOW });
    expect(ids(out).sort()).toEqual(['em', 'kw']);
  });

  it('keywords mode does not call the embedder; embeddings mode skips keywords', async () => {
    await seed('kw', 'zorgblat especial');
    await seed('em', 'otra cosa distinta', { embedding: unit(0) });
    const kw = await service.retrieve(profile, { now: NOW, mode: 'keywords' });
    expect(ids(kw)).toEqual(['kw']);
    expect(embed).not.toHaveBeenCalled();

    const spy = vi.spyOn(repo, 'keywordSearch');
    const em = await service.retrieve(profile, {
      now: NOW,
      mode: 'embeddings',
    });
    expect(ids(em)).toEqual(['em']);
    expect(spy).not.toHaveBeenCalled();
  });

  it("applies the profile's departments and budget", async () => {
    await seed('in', 'zorgblat', {
      department: 'Antioquia',
      basePriceCop: 500,
    });
    await seed('dep', 'zorgblat', { department: 'Cauca', basePriceCop: 500 });
    await seed('big', 'zorgblat', {
      department: 'Antioquia',
      basePriceCop: 5000,
    });
    const out = await service.retrieve(
      { ...profile, departments: ['Antioquia'], minCop: 100, maxCop: 1000 },
      { now: NOW, mode: 'keywords' },
    );
    expect(ids(out)).toEqual(['in']);
  });

  it('passes now through, so a pinned time finds processes whose deadline has since passed', async () => {
    await seed('old', 'zorgblat', {
      offerDeadline: new Date('2026-01-10T00:00:00Z'),
    });
    const pinned = new Date('2026-01-01T00:00:00Z');
    expect(
      ids(await service.retrieve(profile, { now: pinned, mode: 'keywords' })),
    ).toEqual(['old']);
    expect(
      await service.retrieve(profile, { now: NOW, mode: 'keywords' }),
    ).toEqual([]);
  });

  it('never returns two processes with the same content_key', async () => {
    await seed('a', 'zorgblat', { contentKey: 'same', embedding: unit(0) });
    await seed('b', 'zorgblat', { contentKey: 'same', embedding: unit(0) });
    const out = await service.retrieve(profile, { now: NOW });
    expect(out).toHaveLength(1);
  });

  it('returns full process records in rank order', async () => {
    await seed('one', 'zorgblat');
    await seed('two', 'zorgblat zorgblat desarrollo de software');
    await seed('three', 'nada', { embedding: unit(0) });
    const out = await service.retrieve(profile, { now: NOW });
    expect(out[0]).toMatchObject({
      entity: 'ENTIDAD',
      modality: 'Mínima cuantía',
    });
    expect(out[0].description).toBeDefined();
    expect(ids(out)).toHaveLength(3);
    const kw = await service.retrieve(profile, { now: NOW, mode: 'keywords' });
    expect(ids(kw)[0]).toBe('two');
  });
});
