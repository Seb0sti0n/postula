import { Module } from '@nestjs/common';
import { DocumentsRepository } from './documents.repository.js';
import { SecopDocumentsClient } from './secop-documents.client.js';

/** What the process page asks for after responding; Task 3's DocumentFetchService implements it. */
export interface DocumentFetcher {
  schedule(portfolioId: string): void;
}
export const DOCUMENT_FETCHER = Symbol('DOCUMENT_FETCHER');

@Module({
  providers: [
    {
      provide: SecopDocumentsClient,
      useFactory: () => new SecopDocumentsClient(),
    },
    {
      provide: DOCUMENT_FETCHER,
      useValue: { schedule: () => {} } satisfies DocumentFetcher,
    },
    DocumentsRepository,
  ],
  exports: [SecopDocumentsClient, DOCUMENT_FETCHER, DocumentsRepository],
})
export class DocumentsModule {}
