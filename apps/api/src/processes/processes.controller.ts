import {
  Controller,
  Get,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  DOCUMENT_FETCHER,
  type DocumentFetcher,
} from '../documents/documents.module.js';
import {
  DocumentsRepository,
  type DocumentStatus,
} from '../documents/documents.repository.js';
import { SecopDocumentsClient } from '../documents/secop-documents.client.js';
import { LLM, type Llm } from '../llm/llm.js';
import { toView, type ProcessView } from '../matching/match-events.js';
import { ProcessesRepository } from './processes.repository.js';

const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 60 * 1000;
const CLIENT_ID = /^[0-9a-f-]{36}$/;

export type DocumentView = {
  id: string;
  name: string;
  extension: string;
  sizeBytes: number | null;
  uploadedAt: string | null;
  url: string | null;
  source: 'secop' | 'upload';
  status: DocumentStatus;
};

export type ProcessDetail = {
  process: ProcessView & { descriptionFull: string; isOpen: boolean };
  documents: DocumentView[];
  chat: 'available' | 'no-llm';
};

@Controller('processes')
export class ProcessesController {
  private readonly logger = new Logger(ProcessesController.name);

  constructor(
    private readonly processes: ProcessesRepository,
    private readonly documents: DocumentsRepository,
    private readonly secopDocuments: SecopDocumentsClient,
    @Inject(DOCUMENT_FETCHER) private readonly fetcher: DocumentFetcher,
    @Inject(LLM) private readonly llm: Llm | null,
  ) {}

  @Get(':id')
  async detail(
    @Param('id') id: string,
    @Query('clientId') clientId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProcessDetail> {
    const record = await this.processes.findById(id);
    if (!record)
      throw new NotFoundException({ message: 'Proceso no encontrado' });

    const portfolioId = record.portfolioId;
    if (portfolioId) {
      await this.refreshList(portfolioId);
      // Task 3 downloads after the answer is out, so the visitor never waits for it.
      res.once('finish', () => {
        try {
          this.fetcher.schedule(portfolioId);
        } catch (error) {
          this.logger.error(
            `Could not schedule documents of ${portfolioId}: ${String(error)}`,
          );
        }
      });
    }
    const rows = portfolioId
      ? await this.documents.listForProcess(
          portfolioId,
          clientId && CLIENT_ID.test(clientId) ? clientId : null,
        )
      : [];
    return {
      process: {
        ...toView(record),
        descriptionFull: record.description,
        isOpen: record.isOpen,
      },
      documents: rows.map((row) => ({
        id: row.id,
        name: row.name,
        extension: row.extension,
        sizeBytes: row.sizeBytes,
        uploadedAt: row.uploadedAt?.toISOString() ?? null,
        url: row.url,
        source: row.source,
        status: row.status,
      })),
      chat: this.llm ? 'available' : 'no-llm',
    };
  }

  private async refreshList(portfolioId: string): Promise<void> {
    const { listedAt, failedAt } =
      await this.documents.listingState(portfolioId);
    const now = new Date();
    if (listedAt && now.getTime() - listedAt.getTime() < REFRESH_AFTER_MS)
      return;
    if (failedAt && now.getTime() - failedAt.getTime() < RETRY_AFTER_FAILURE_MS)
      return;
    try {
      await this.documents.upsertListed(
        portfolioId,
        await this.secopDocuments.list(portfolioId, now),
      );
      await this.documents.markListed(portfolioId);
    } catch (error) {
      this.logger.warn(
        `Could not list documents of ${portfolioId}: ${String(error)}`,
      );
      await this.documents.markFailed(portfolioId);
    }
  }
}
