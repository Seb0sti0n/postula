import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, max, or, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { documents, type DocumentStatus } from '../db/schema.js';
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

  /** When this process's SECOP list was last stored; null if never. */
  async lastListedAt(portfolioId: string): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: max(documents.listedAt) })
      .from(documents)
      .where(
        and(
          eq(documents.portfolioId, portfolioId),
          eq(documents.source, 'secop'),
        ),
      );
    return row?.at ?? null;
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
}
