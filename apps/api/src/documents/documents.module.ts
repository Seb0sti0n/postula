import { Module } from '@nestjs/common';
import { DocumentsRepository } from './documents.repository.js';
import { DocumentFetchService } from './document-fetch.service.js';
import { SecopDocumentsClient } from './secop-documents.client.js';

/** What the process page asks for after responding; DocumentFetchService implements it. */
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
    DocumentsRepository,
    {
      provide: DocumentFetchService,
      inject: [DocumentsRepository],
      useFactory: (repo: DocumentsRepository) => new DocumentFetchService(repo),
    },
    { provide: DOCUMENT_FETCHER, useExisting: DocumentFetchService },
  ],
  exports: [
    SecopDocumentsClient,
    DOCUMENT_FETCHER,
    DocumentFetchService,
    DocumentsRepository,
  ],
})
export class DocumentsModule {}
