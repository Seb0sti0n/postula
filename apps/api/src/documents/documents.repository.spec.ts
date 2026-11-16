import { documents } from '../db/schema.js';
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
});
