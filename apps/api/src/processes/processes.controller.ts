import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Catch,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  HttpException,
  UploadedFile,
  UseFilters,
  UseInterceptors,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { DocumentFetchService } from '../documents/document-fetch.service.js';
import {
  DOCUMENT_FETCHER,
  type DocumentFetcher,
} from '../documents/documents.module.js';
import {
  DocumentsRepository,
  type DocumentRow,
  type DocumentStatus,
} from '../documents/documents.repository.js';
import { SecopDocumentsClient } from '../documents/secop-documents.client.js';
import { LLM, type Llm } from '../llm/llm.js';
import {
  LlmQuota,
  MAX_UPLOADS_PER_DAY,
  LISTING_QUOTA,
  UPLOAD_QUOTA,
  quotaKey,
} from '../matching/llm-quota.js';
import { toView, type ProcessView } from '../matching/match-events.js';
import { EntityHistoryService } from '../history/history.service.js';
import type { EntityHistory } from '../history/secop-contracts.client.js';
import { REFRESH_AFTER_MS, RETRY_AFTER_FAILURE_MS } from '../refresh-policy.js';
import { ProcessesRepository } from './processes.repository.js';

const CLIENT_ID = /^[0-9a-f-]{36}$/;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

// @types/multer is not installed, so only the fields used here are typed.
type UploadedPdf = { originalname: string; buffer: Buffer };

/** Multer's size limit surfaces as a 413 with an English message; the visitor gets Spanish. */
@Catch(PayloadTooLargeException)
class UploadTooLargeFilter implements ExceptionFilter {
  catch(_: PayloadTooLargeException, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(413)
      .json({ message: 'El archivo supera 20 MB' });
  }
}

const toDocumentView = (row: DocumentRow): DocumentView => ({
  id: row.id,
  name: row.name,
  extension: row.extension,
  sizeBytes: row.sizeBytes,
  uploadedAt: row.uploadedAt?.toISOString() ?? null,
  url: row.url,
  source: row.source,
  status: row.status,
});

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
  /** False until SECOP's list was read once: an empty list then means "not checked", not "none". */
  documentsListed: boolean;
  chat: 'available' | 'no-llm';
};

export type HistoryResponse = {
  status: 'ok' | 'unavailable' | 'no-code';
  history: EntityHistory | null;
};

@Controller('processes')
export class ProcessesController {
  private readonly logger = new Logger(ProcessesController.name);

  constructor(
    private readonly processes: ProcessesRepository,
    private readonly documents: DocumentsRepository,
    private readonly secopDocuments: SecopDocumentsClient,
    private readonly fetchService: DocumentFetchService,
    @Inject(DOCUMENT_FETCHER) private readonly fetcher: DocumentFetcher,
    @Inject(LLM) private readonly llm: Llm | null,
    @Inject(UPLOAD_QUOTA) private readonly uploadQuota: LlmQuota,
    @Inject(LISTING_QUOTA) private readonly listingQuota: LlmQuota,
    private readonly entityHistory: EntityHistoryService,
  ) {}

  private readonly listing = new Map<string, Promise<boolean>>();

  // Declared before ':id', which would otherwise read "open-count" as an id.
  @Get('open-count')
  async openCount(): Promise<{ open: number }> {
    return { open: await this.processes.countOpenAhead(new Date()) };
  }

  @Get(':id')
  async detail(
    @Param('id') id: string,
    @Query('clientId') clientId: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProcessDetail> {
    const record = await this.processes.findById(id);
    if (!record)
      throw new NotFoundException({ message: 'Proceso no encontrado' });

    const portfolioId = record.portfolioId;
    if (portfolioId) {
      const allowed = await this.refreshList(portfolioId, quotaKey(req.ip));
      // Downloads start after the answer is out, so the visitor never waits for them.
      if (allowed)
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
    // A process without a portfolio id has no SECOP documents to list.
    const documentsListed = portfolioId
      ? (await this.documents.listingState(portfolioId)).listedAt !== null
      : true;
    return {
      process: {
        ...toView(record),
        descriptionFull: record.description,
        isOpen: record.isOpen,
      },
      documents: rows.map(toDocumentView),
      documentsListed,
      chat: this.llm ? 'available' : 'no-llm',
    };
  }

  @Get(':id/history')
  async history(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<HistoryResponse> {
    const record = await this.processes.findById(id);
    if (!record)
      throw new NotFoundException({ message: 'Proceso no encontrado' });
    if (!record.entityCode) return { status: 'no-code', history: null };
    const history = await this.entityHistory.lookup(
      record.entityCode,
      quotaKey(req.ip),
    );
    return { status: history ? 'ok' : 'unavailable', history };
  }

  @Post(':id/documents')
  @HttpCode(201)
  @UseFilters(UploadTooLargeFilter)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
      // Multer reads file names as latin1 by default, which garbles accents.
      defParamCharset: 'utf8',
    }),
  )
  async upload(
    @Param('id') id: string,
    @Query('clientId') clientId: string | undefined,
    @UploadedFile() file: UploadedPdf | undefined,
    @Req() req: Request,
  ): Promise<DocumentView> {
    if (!clientId || !CLIENT_ID.test(clientId))
      throw new BadRequestException({
        message: 'Falta el identificador del navegador',
      });
    const record = await this.processes.findById(id);
    if (!record?.portfolioId)
      throw new NotFoundException({ message: 'Proceso no encontrado' });
    if (!file || file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-')
      throw new BadRequestException({ message: 'Sube un archivo PDF' });

    const sha = createHash('sha256').update(file.buffer).digest('hex');
    const docId = `upload:${sha}:${clientId}`;
    const known = await this.documents.findById(docId);
    if (known && known.status !== 'failed') return toDocumentView(known);
    // Per connection, not per clientId: the browser picks its own clientId.
    if (!this.uploadQuota.tryTake(quotaKey(req.ip), new Date()))
      throw new HttpException(
        {
          message: `Alcanzaste el límite de ${MAX_UPLOADS_PER_DAY} archivos por día desde tu conexión`,
        },
        429,
      );
    const { row, created } = await this.documents.addUpload({
      id: docId,
      portfolioId: record.portfolioId,
      name: file.originalname.slice(0, 200),
      sizeBytes: file.buffer.length,
      clientId,
    });
    if (!created) return toDocumentView(row);
    try {
      // pdfjs rejects a Buffer, so hand it a plain Uint8Array over the same memory.
      await this.fetchService.ingestQueued(
        row.id,
        new Uint8Array(
          file.buffer.buffer,
          file.buffer.byteOffset,
          file.buffer.length,
        ),
      );
    } catch (error) {
      this.logger.warn(`Could not read upload ${row.id}: ${String(error)}`);
      await this.documents.setStatus(row.id, 'failed', {
        error: String(error instanceof Error ? error.message : error).slice(
          0,
          300,
        ),
      });
    }
    return toDocumentView((await this.documents.findById(row.id))!);
  }

  /** False when the visitor's listing quota stopped a needed listing: the page then shows only known documents. */
  private refreshList(portfolioId: string, ipKey: string): Promise<boolean> {
    // Concurrent visits and polls share one listing call.
    const running = this.listing.get(portfolioId);
    if (running) return running;
    const run = this.doRefresh(portfolioId, ipKey).finally(() =>
      this.listing.delete(portfolioId),
    );
    this.listing.set(portfolioId, run);
    return run;
  }

  private async doRefresh(
    portfolioId: string,
    ipKey: string,
  ): Promise<boolean> {
    const { listedAt, failedAt } =
      await this.documents.listingState(portfolioId);
    const now = new Date();
    if (listedAt && now.getTime() - listedAt.getTime() < REFRESH_AFTER_MS)
      return true;
    if (failedAt && now.getTime() - failedAt.getTime() < RETRY_AFTER_FAILURE_MS)
      return true;
    if (!this.listingQuota.tryTake(ipKey, now)) return false;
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
    return true;
  }
}
