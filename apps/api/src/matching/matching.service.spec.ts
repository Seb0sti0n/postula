import { Logger } from '@nestjs/common';
import { openTestDb } from '../../test/test-db.js';
import type { Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import { LlmCacheMissError } from '../llm/file-cached-llm.js';
import type { Llm } from '../llm/llm.js';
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
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await db.delete(processes);
    embed = vi.fn(async () => [unit(0)]);
    service = new MatchingService(repo, { embed } as Embedder, null);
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
    // b ranks better; a would win a tie by id, so b winning proves rank decides.
    await seed('a', 'zorgblat', { contentKey: 'same' });
    await seed('b', 'zorgblat zorgblat desarrollo de software', {
      contentKey: 'same',
    });
    const out = await service.retrieve(profile, { now: NOW });
    expect(ids(out)).toEqual(['b']);
  });

  it('returns full process records in rank order', async () => {
    await seed('one', 'zorgblat');
    await seed('two', 'zorgblat zorgblat desarrollo de software', {
      embedding: unit(0),
    });
    await seed('three', 'nada', { embedding: unit(0) });
    const out = await service.retrieve(profile, { now: NOW });
    // two: keyword 1 + embedding 2; three: embedding 1; one: keyword 2.
    expect(out[0]).toMatchObject({
      entity: 'ENTIDAD',
      modality: 'Mínima cuantía',
    });
    expect(ids(out)).toEqual(['two', 'three', 'one']);
    const kw = await service.retrieve(profile, { now: NOW, mode: 'keywords' });
    expect(ids(kw)[0]).toBe('two');
  });

  describe('match', () => {
    // Re-rank stream whose elements are fn().matches; fn may throw.
    const rerankAnswering = (fn: () => unknown) =>
      vi.fn(() => ({
        elements: (async function* () {
          yield* (fn() as { matches: unknown[] }).matches;
        })(),
        usage: Promise.resolve({ inputTokens: 0, outputTokens: 0 }),
      }));
    const llmAnswering = (fn: () => unknown) =>
      ({
        generateObject: vi.fn(),
        streamArray: rerankAnswering(fn),
      }) as unknown as Llm;
    const withLlm = (llm: Llm | null) =>
      new MatchingService(repo, { embed } as Embedder, llm);

    beforeEach(async () => {
      await seed('one', 'zorgblat');
      await seed('two', 'zorgblat zorgblat desarrollo de software');
    });

    it('match returns re-ranked processes with reasons', async () => {
      const llm = llmAnswering(() => ({
        matches: [
          { id: 'one', reason: 'Primero.' },
          { id: 'two', reason: 'Segundo.' },
        ],
      }));
      const out = await withLlm(llm).match(profile, { now: NOW });
      expect(out.degraded).toBe(false);
      expect(out.matches.map((m) => [m.process.id, m.reason])).toEqual([
        ['one', 'Primero.'],
        ['two', 'Segundo.'],
      ]);
    });

    it('applies the limit after re-ranking', async () => {
      const llm = llmAnswering(() => ({
        matches: [
          { id: 'two', reason: 'a' },
          { id: 'one', reason: 'b' },
        ],
      }));
      const out = await withLlm(llm).match(profile, { now: NOW, limit: 1 });
      expect(out.matches.map((m) => m.process.id)).toEqual(['two']);
    });

    it('falls back to retrieval order when the LLM throws', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      const llm = llmAnswering(() => {
        throw new Error('boom');
      });
      const out = await withLlm(llm).match(profile, { now: NOW });
      const retrieved = await service.retrieve(profile, { now: NOW });
      expect(out.degraded).toBe(true);
      expect(out.matches.map((m) => m.process.id)).toEqual(ids(retrieved));
      expect(out.matches.every((m) => m.reason === null)).toBe(true);
      expect(error).toHaveBeenCalled();
    });

    it('is degraded when no LLM is configured', async () => {
      const out = await withLlm(null).match(profile, { now: NOW });
      expect(out.degraded).toBe(true);
      expect(out.matches).toHaveLength(2);
      expect(out.matches[0].reason).toBeNull();
    });

    it('an LLM that keeps nothing yields no matches and is not degraded', async () => {
      const llm = llmAnswering(() => ({ matches: [] }));
      const out = await withLlm(llm).match(profile, { now: NOW });
      expect(out).toEqual({ matches: [], degraded: false, expanded: null });
    });

    it('makes no re-rank call when nothing was retrieved', async () => {
      await db.delete(processes);
      const llm = llmAnswering(() => ({ matches: [] }));
      const stream = vi.spyOn(llm, 'streamArray');
      const out = await withLlm(llm).match(profile, { now: NOW });
      expect(out).toEqual({ matches: [], degraded: false, expanded: null });
      expect(stream).not.toHaveBeenCalled();
    });

    it('rethrows a cache miss instead of degrading', async () => {
      const llm = llmAnswering(() => {
        throw new LlmCacheMissError({ model: 'm', schemaName: 's' });
      });
      await expect(withLlm(llm).match(profile, { now: NOW })).rejects.toThrow(
        LlmCacheMissError,
      );
    });
    describe('expand', () => {
      const termsLlm = (fn: () => unknown) =>
        ({
          generateObject: vi.fn(async () => ({
            object: fn(),
            usage: { inputTokens: 0, outputTokens: 0 },
          })),
          streamArray: rerankAnswering(() => ({ matches: [] })),
        }) as unknown as Llm;

      it('passes expanded terms to retrieval when expand is on', async () => {
        const spy = vi.spyOn(MatchingService.prototype, 'retrieve');
        const out = await withLlm(
          termsLlm(() => ({ terms: ['Plataforma Web'] })),
        ).match(profile, { now: NOW, expand: true });
        expect(spy.mock.calls[0][1]).toMatchObject({
          extraTerms: ['plataforma web'],
        });
        expect(out.expanded).toBe(true);
      });

      it('without an LLM, expansion is reported as failed and nothing is called', async () => {
        const out = await withLlm(null).match(profile, {
          now: NOW,
          expand: true,
        });
        expect(out).toMatchObject({ expanded: false, degraded: true });
      });

      it('an empty description needs no expansion call and counts as expanded', async () => {
        const llm = termsLlm(() => ({ terms: ['x'] }));
        const generate = vi.spyOn(llm, 'generateObject');
        const stream = vi.spyOn(llm, 'streamArray');
        const out = await withLlm(llm).match(
          { ...profile, description: '  ' },
          { now: NOW, expand: true },
        );
        expect(out.expanded).toBe(true);
        expect(generate).not.toHaveBeenCalled();
        expect(stream).toHaveBeenCalledTimes(1);
      });

      it('does not expand unless asked', async () => {
        const llm = termsLlm(() => ({ terms: ['x'] }));
        const generate = vi.spyOn(llm, 'generateObject');
        const stream = vi.spyOn(llm, 'streamArray');
        const out = await withLlm(llm).match(profile, { now: NOW });
        expect(out.expanded).toBeNull();
        expect(generate).not.toHaveBeenCalled();
        expect(stream).toHaveBeenCalledTimes(1);
      });

      it('continues without expansion when it fails', async () => {
        const error = vi
          .spyOn(Logger.prototype, 'error')
          .mockImplementation(() => {});
        const out = await withLlm(
          termsLlm(() => {
            throw new Error('boom');
          }),
        ).match(profile, { now: NOW, expand: true });
        expect(out.expanded).toBe(false);
        expect(out.degraded).toBe(false);
        expect(error).toHaveBeenCalled();
      });

      it('rethrows a cache miss from expansion', async () => {
        const llm = termsLlm(() => {
          throw new LlmCacheMissError({ model: 'm', schemaName: 's' });
        });
        await expect(
          withLlm(llm).match(profile, { now: NOW, expand: true }),
        ).rejects.toThrow(LlmCacheMissError);
      });
    });
  });
});
