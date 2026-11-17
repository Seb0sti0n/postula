import { documentChunks, documentListings, documents } from '../db/schema.js';
import type { Db } from '../db/db.module.js';
import { openTestDb } from '../../test/test-db.js';
import { DocumentsRepository } from './documents.repository.js';

const ref = (id: string, extension = 'pdf') => ({
  id,
  name: `${id}.${extension}`,
  extension,
  sizeBytes: 10,
  uploadedAt: new Date('2026-09-03T05:00:00Z'),
  url: `https://x/${id}`,
});

describe('DocumentsRepository', () => {
  let db: Db;
  let repo: DocumentsRepository;
  beforeAll(async () => {
    db = await openTestDb();
    repo = new DocumentsRepository(db);
  });
  beforeEach(async () => {
    await db.delete(documents);
    await db.delete(documentListings);
  });
  afterAll(async () => {
    await db.$client.end();
  });

  it('a docx is stored as unsupported', async () => {
    await repo.upsertListed('P1', [ref('1', 'docx'), ref('2')]);
    const rows = await repo.listForProcess('P1', null);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
      1: 'unsupported',
      2: 'listed',
    });
  });

  it('a duplicate id in one listing does not fail the insert', async () => {
    await repo.upsertListed('P1', [ref('1'), ref('1')]);
    expect(await repo.listForProcess('P1', null)).toHaveLength(1);
  });

  it('a failed upload is pending again when re-added', async () => {
    const up = {
      id: 'upload:a:c',
      portfolioId: 'P1',
      name: 'u.pdf',
      sizeBytes: 1,
      clientId: 'c',
    };
    await repo.addUpload(up);
    await repo.setStatus(up.id, 'failed', { error: 'x' });
    const again = await repo.addUpload(up);
    expect(again.created).toBe(true);
    expect((await repo.findById(up.id))?.status).toBe('pending');
  });

  it('relisting keeps a parsed document parsed', async () => {
    await repo.upsertListed('P1', [ref('1')]);
    await repo.setStatus('1', 'parsed', { pages: 3 });
    await repo.upsertListed('P1', [ref('1')]);
    const [row] = await repo.listForProcess('P1', null);
    expect(row).toMatchObject({ status: 'parsed', pages: 3 });
  });

  it("another client's upload is not listed", async () => {
    const upload = (id: string, clientId: string) => ({
      id,
      portfolioId: 'P1',
      name: 'u.pdf',
      extension: 'pdf',
      source: 'upload' as const,
      clientId,
      status: 'parsed' as const,
    });
    await db
      .insert(documents)
      .values([upload('upload:a', 'me'), upload('upload:b', 'other')]);
    await repo.upsertListed('P1', [ref('1')]);
    expect(
      (await repo.listForProcess('P1', 'me')).map((r) => r.id).sort(),
    ).toEqual(['1', 'upload:a']);
    expect((await repo.listForProcess('P1', null)).map((r) => r.id)).toEqual([
      '1',
    ]);
  });

  it('remembers a listing and a failure per portfolio', async () => {
    expect(await repo.listingState('P1')).toEqual({
      listedAt: null,
      failedAt: null,
    });
    await repo.markFailed('P1');
    const failed = await repo.listingState('P1');
    expect(failed.failedAt).toBeInstanceOf(Date);
    expect(failed.listedAt).toBeNull();
    await repo.markListed('P1');
    const ok = await repo.listingState('P1');
    expect(ok.listedAt).toBeInstanceOf(Date);
    expect(ok.failedAt).toBeNull();
  });
});

describe('DocumentsRepository.searchChunks', () => {
  let db: Db;
  let repo: DocumentsRepository;
  const doc = (
    id: string,
    over: Partial<typeof documents.$inferInsert> = {},
  ) => ({
    id,
    portfolioId: 'P1',
    name: `${id}.pdf`,
    extension: 'pdf',
    source: 'secop' as const,
    url: `https://x/${id}`,
    status: 'parsed' as const,
    ...over,
  });
  const chunk = (documentId: string, ord: number, text: string) => ({
    documentId,
    page: ord + 1,
    ord,
    text,
  });
  beforeAll(async () => {
    db = await openTestDb();
    repo = new DocumentsRepository(db);
  });
  beforeEach(async () => {
    await db.delete(documents);
  });
  afterAll(async () => {
    await db.$client.end();
  });

  it('finds the chunk that answers a Spanish question', async () => {
    await db.insert(documents).values(doc('a'));
    await db
      .insert(documentChunks)
      .values([
        chunk('a', 0, 'Objeto del contrato y alcance.'),
        chunk('a', 1, 'Experiencia mínima de cinco años.'),
      ]);
    const hits = await repo.searchChunks(
      'P1',
      null,
      '¿cuánta experiencia piden?',
      5,
    );
    expect(hits[0]).toEqual({
      documentId: 'a',
      documentName: 'a.pdf',
      documentUrl: 'https://x/a',
      page: 2,
      text: 'Experiencia mínima de cinco años.',
    });
  });

  it("does not search another process's or another client's chunks", async () => {
    await db
      .insert(documents)
      .values([
        doc('a'),
        doc('other', { portfolioId: 'P2' }),
        doc('mine', { source: 'upload', clientId: 'me', url: null }),
        doc('theirs', { source: 'upload', clientId: 'you', url: null }),
      ]);
    await db
      .insert(documentChunks)
      .values(
        ['a', 'other', 'mine', 'theirs'].map((id) =>
          chunk(id, 0, 'Experiencia mínima de cinco años.'),
        ),
      );
    const ids = async (client: string | null) =>
      (await repo.searchChunks('P1', client, 'experiencia', 10))
        .map((h) => h.documentId)
        .sort();
    expect(await ids('me')).toEqual(['a', 'mine']);
    expect(await ids(null)).toEqual(['a']);
  });

  it('falls back to the first chunks of the pliego when nothing matches', async () => {
    await db
      .insert(documents)
      .values([
        doc('anexo', { name: 'Anexo 3.pdf' }),
        doc('pliego', { name: 'Pliego de condiciones.pdf' }),
        doc('listed', { name: 'Pliego definitivo.pdf', status: 'listed' }),
      ]);
    await db
      .insert(documentChunks)
      .values([
        chunk('anexo', 0, 'Otra cosa.'),
        chunk('pliego', 1, 'Segundo.'),
        chunk('pliego', 0, 'Primero.'),
      ]);
    const hits = await repo.searchChunks('P1', null, 'zorgblat', 5);
    expect(hits.map((h) => [h.documentId, h.text])).toEqual([
      ['pliego', 'Primero.'],
      ['pliego', 'Segundo.'],
    ]);
  });
});
