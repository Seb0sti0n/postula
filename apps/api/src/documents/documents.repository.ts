import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import {
  documentChunks,
  documentListings,
  documents,
  type DocumentStatus,
} from '../db/schema.js';
import type { Chunk } from './chunks.js';
import type { DocumentRef } from './secop-documents.client.js';

export type DocumentRow = typeof documents.$inferSelect;
export type { DocumentStatus };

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
    await this.db
      .insert(documents)
      .values(
        refs.map((ref) => ({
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
    return { row: existing!, created: false };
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
    await this.db
      .update(documents)
      .set({ status: 'listed' })
      .where(eq(documents.status, 'pending'));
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
}
