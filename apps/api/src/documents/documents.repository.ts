import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  documentChunks,
  documentListings,
  documents,
  type DocumentStatus,
} from '../db/schema.js';
import { rankDocuments } from './document-rank.js';
import type { Chunk } from './chunks.js';
import type { DocumentRef } from './secop-documents.client.js';

export type DocumentRow = typeof documents.$inferSelect;
export type { DocumentStatus };

export type ChunkHit = {
  documentId: string;
  documentName: string;
  documentUrl: string | null;
  page: number;
  text: string;
};

@Injectable()
export class DocumentsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** SECOP files plus this client's own uploads, newest SECOP upload first. */
  listForProcess(
    portfolioId: string,
    clientId: string | null,
  ): Promise<DocumentRow[]> {
    return this.db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.portfolioId, portfolioId),
          clientId === null
            ? eq(documents.source, 'secop')
            : or(
                eq(documents.source, 'secop'),
                eq(documents.clientId, clientId),
              ),
        ),
      )
      .orderBy(desc(documents.uploadedAt), documents.id);
  }

  /** Inserts unknown ids; known rows only get a fresh listed_at, so a status is never downgraded. */
  async upsertListed(portfolioId: string, refs: DocumentRef[]): Promise<void> {
    if (refs.length === 0) return;
    // One id twice in a batch would make ON CONFLICT DO UPDATE fail the whole insert.
    const unique = [...new Map(refs.map((ref) => [ref.id, ref])).values()];
    await this.db
      .insert(documents)
      .values(
        unique.map((ref) => ({
          id: ref.id,
          portfolioId,
          name: ref.name,
          extension: ref.extension,
          sizeBytes: ref.sizeBytes,
          uploadedAt: ref.uploadedAt,
          url: ref.url,
          source: 'secop' as const,
          status:
            ref.extension === 'pdf'
              ? ('listed' as const)
              : ('unsupported' as const),
        })),
      )
      .onConflictDoUpdate({
        target: documents.id,
        set: { listedAt: sql`now()` },
      });
  }

  /** Stores an upload's row; returns it with `created` false when this client already uploaded the same file. */
  async addUpload(
    row: Pick<
      DocumentRow,
      'id' | 'portfolioId' | 'name' | 'sizeBytes' | 'clientId'
    >,
  ): Promise<{ row: DocumentRow; created: boolean }> {
    const [inserted] = await this.db
      .insert(documents)
      .values({
        ...row,
        extension: 'pdf',
        uploadedAt: new Date(),
        url: null,
        source: 'upload',
        status: 'pending',
      })
      .onConflictDoNothing()
      .returning();
    if (inserted) return { row: inserted, created: true };
    const [existing] = await this.db
      .select()
      .from(documents)
      .where(eq(documents.id, row.id));
    if (existing!.status !== 'failed')
      return { row: existing!, created: false };
    // A failed upload is read again instead of staying dead.
    await this.setStatus(row.id, 'pending');
    return {
      row: { ...existing!, status: 'pending', error: null },
      created: true,
    };
  }

  async findById(id: string): Promise<DocumentRow | null> {
    const [row] = await this.db
      .select()
      .from(documents)
      .where(eq(documents.id, id));
    return row ?? null;
  }

  async listingState(
    portfolioId: string,
  ): Promise<{ listedAt: Date | null; failedAt: Date | null }> {
    const [row] = await this.db
      .select()
      .from(documentListings)
      .where(eq(documentListings.portfolioId, portfolioId));
    return { listedAt: row?.listedAt ?? null, failedAt: row?.failedAt ?? null };
  }

  /** Records a successful listing, even an empty one. */
  async markListed(portfolioId: string): Promise<void> {
    await this.db
      .insert(documentListings)
      .values({ portfolioId, listedAt: new Date() })
      .onConflictDoUpdate({
        target: documentListings.portfolioId,
        set: { listedAt: new Date(), failedAt: null },
      });
  }

  /** Records a failed listing; the last good `listedAt` is kept. */
  async markFailed(portfolioId: string): Promise<void> {
    await this.db
      .insert(documentListings)
      .values({ portfolioId, failedAt: new Date() })
      .onConflictDoUpdate({
        target: documentListings.portfolioId,
        set: { failedAt: new Date() },
      });
  }

  async setStatus(
    id: string,
    status: DocumentStatus,
    extra: { pages?: number; error?: string } = {},
  ): Promise<void> {
    await this.db
      .update(documents)
      .set({ status, pages: extra.pages ?? null, error: extra.error ?? null })
      .where(eq(documents.id, id));
  }

  async resetPending(): Promise<void> {
    // An upload's bytes are gone after a restart and it is never picked again, so it fails.
    await this.db
      .update(documents)
      .set({ status: 'listed' })
      .where(
        and(eq(documents.status, 'pending'), eq(documents.source, 'secop')),
      );
    await this.db
      .update(documents)
      .set({ status: 'failed', error: 'Interrumpido por un reinicio' })
      .where(
        and(eq(documents.status, 'pending'), eq(documents.source, 'upload')),
      );
  }

  async replaceChunks(documentId: string, chunks: Chunk[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(documentChunks)
        .where(eq(documentChunks.documentId, documentId));
      for (let i = 0; i < chunks.length; i += 500) {
        await tx
          .insert(documentChunks)
          .values(chunks.slice(i, i + 500).map((c) => ({ documentId, ...c })));
      }
    });
  }

  /**
   * The `limit` chunks of this process's SECOP documents (plus this client's uploads) that best match
   * the question, any of its words counting. With no match, the first chunks of the top-ranked parsed document.
   */
  async searchChunks(
    portfolioId: string,
    clientId: string | null,
    question: string,
    limit: number,
  ): Promise<ChunkHit[]> {
    const visible = and(
      eq(documents.portfolioId, portfolioId),
      clientId === null
        ? eq(documents.source, 'secop')
        : or(eq(documents.source, 'secop'), eq(documents.clientId, clientId)),
    );
    const columns = {
      documentId: documents.id,
      documentName: documents.name,
      documentUrl: documents.url,
      page: documentChunks.page,
      text: documentChunks.text,
    };
    // websearch_to_tsquery ANDs the words; OR them so one stopword-like term cannot hide the answer.
    const query = sql`replace(websearch_to_tsquery('spanish', ${question})::text, '&', '|')::tsquery`;
    const hits = await this.db
      .select(columns)
      .from(documentChunks)
      .innerJoin(documents, eq(documents.id, documentChunks.documentId))
      .where(and(visible, sql`${documentChunks.search} @@ ${query}`))
      .orderBy(
        sql`ts_rank_cd(${documentChunks.search}, ${query}) desc`,
        documents.id,
        documentChunks.ord,
      )
      .limit(limit);
    if (hits.length > 0) return hits;
    const [first] = rankDocuments(
      (await this.listForProcess(portfolioId, clientId)).filter(
        (d) => d.status === 'parsed',
      ),
    );
    if (!first) return [];
    return this.db
      .select(columns)
      .from(documentChunks)
      .innerJoin(documents, eq(documents.id, documentChunks.documentId))
      .where(eq(documents.id, first.id))
      .orderBy(documentChunks.ord)
      .limit(limit);
  }
}
