import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { RETRY_AFTER_FAILURE_MS } from '../refresh-policy.js';
import { USER_AGENT } from '../secop/secop.client.js';
import { MIN_TEXT_CHARS, chunkPages } from './chunks.js';
import {
  DocumentsRepository,
  type DocumentRow,
  type DocumentStatus,
} from './documents.repository.js';
import { rankDocuments } from './document-rank.js';
import { readPdfPages } from './pdf-text.js';

export const MAX_DOCS_PER_PROCESS = 8;
export const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** Listed PDFs worth reading: pliego-like names first, then newest; capped by count and total size. */
export function pickDocuments(rows: DocumentRow[]): DocumentRow[] {
  const candidates = rankDocuments(
    rows.filter(
      (r) =>
        (r.status === 'listed' || r.status === 'blocked') &&
        r.extension === 'pdf' &&
        (r.sizeBytes ?? 0) <= MAX_PDF_BYTES,
    ),
  );
  // Rows already taken on earlier visits count toward both caps.
  const handled = rows.filter(
    (r) =>
      r.source === 'secop' &&
      r.extension === 'pdf' &&
      r.status !== 'listed' &&
      r.status !== 'unsupported' &&
      r.status !== 'skipped' &&
      r.status !== 'blocked',
  );
  let total = handled.reduce((n, r) => n + (r.sizeBytes ?? 0), 0);
  const picked: DocumentRow[] = [];
  for (const r of candidates) {
    if (handled.length + picked.length >= MAX_DOCS_PER_PROCESS) break;
    if (total + (r.sizeBytes ?? 0) > MAX_TOTAL_BYTES) continue;
    total += r.sizeBytes ?? 0;
    picked.push(r);
  }
  return picked;
}

class TooLargeError extends Error {}
class BlockedError extends Error {}

@Injectable()
export class DocumentFetchService implements OnModuleInit {
  private readonly log = new Logger(DocumentFetchService.name);
  private readonly queued = new Set<string>();
  private readonly scheduling = new Set<Promise<unknown>>();
  private tail: Promise<void> = Promise.resolve();
  // SECOP's firewall blocks clients that don't run JavaScript; we identify honestly and wait instead of retrying.
  private blockedUntil = 0;
  // Uploads never contact SECOP, so they must not wait behind its downloads.
  private uploadTail: Promise<void> = Promise.resolve();

  constructor(
    private readonly repo: DocumentsRepository,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly minTextChars: number = MIN_TEXT_CHARS,
  ) {}

  /** Downloads are queued in memory only, so a restart strands 'pending' rows: let the next visit re-queue them. */
  async onModuleInit(): Promise<void> {
    await this.repo.resetPending();
  }

  /** Fire and forget: reads the process's likely pliegos, one download at a time process-wide. */
  schedule(portfolioId: string): void {
    const p = this.enqueue(portfolioId)
      .catch((err) => this.log.warn(`schedule ${portfolioId}: ${String(err)}`))
      .finally(() => this.scheduling.delete(p));
    this.scheduling.add(p);
  }

  /** Resolves when everything queued so far is done. */
  async idle(): Promise<void> {
    await Promise.all(this.scheduling);
    await Promise.all([this.tail, this.uploadTail]);
  }

  /** Runs `ingest` one upload at a time, apart from the download queue, and resolves with its result. */
  ingestQueued(documentId: string, bytes: Uint8Array): Promise<DocumentStatus> {
    const run = this.uploadTail.then(() => this.ingest(documentId, bytes));
    this.uploadTail = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  async ingest(documentId: string, bytes: Uint8Array): Promise<DocumentStatus> {
    const pages = await readPdfPages(bytes);
    const chunks = chunkPages(pages);
    const total = chunks.reduce((n, c) => n + c.text.length, 0);
    if (total < this.minTextChars) {
      await this.repo.setStatus(documentId, 'no-text', { pages: pages.length });
      return 'no-text';
    }
    await this.repo.replaceChunks(documentId, chunks);
    await this.repo.setStatus(documentId, 'parsed', { pages: pages.length });
    return 'parsed';
  }

  private async enqueue(portfolioId: string): Promise<void> {
    const rows = await this.repo.listForProcess(portfolioId, null);
    for (const r of rows) {
      if (r.status === 'listed' && (r.sizeBytes ?? 0) > MAX_PDF_BYTES) {
        await this.repo.setStatus(r.id, 'too-large');
      }
    }
    // No await between the filter and the add, so two visitors cannot both queue a document.
    const picked = pickDocuments(rows).filter((r) => !this.queued.has(r.id));
    for (const r of picked) this.queued.add(r.id);
    try {
      // Readable PDFs the caps left out: settle them so the page stops showing "reading".
      for (const r of rows) {
        if (
          r.status === 'listed' &&
          r.extension === 'pdf' &&
          (r.sizeBytes ?? 0) <= MAX_PDF_BYTES &&
          !this.queued.has(r.id)
        )
          await this.repo.setStatus(r.id, 'skipped');
      }
      for (const r of picked) await this.repo.setStatus(r.id, 'pending');
    } catch (err) {
      for (const r of picked) this.queued.delete(r.id);
      throw err;
    }
    for (const r of picked) {
      this.tail = this.tail.then(() => this.download(r));
    }
  }

  /** Never throws: the queue must keep going. */
  private async download(row: DocumentRow): Promise<void> {
    try {
      if (Date.now() < this.blockedUntil) throw new BlockedError();
      const bytes = await this.fetchBytes(row.url ?? '');
      await this.ingest(row.id, bytes);
    } catch (err) {
      if (err instanceof BlockedError) {
        await this.repo.setStatus(row.id, 'blocked').catch(() => {});
        return;
      }
      const tooLarge = err instanceof TooLargeError;
      this.log.warn(`document ${row.id}: ${String(err)}`);
      await this.repo
        .setStatus(row.id, tooLarge ? 'too-large' : 'failed', {
          error: tooLarge
            ? undefined
            : String(err instanceof Error ? err.message : err).slice(0, 300),
        })
        .catch(() => {});
    } finally {
      this.queued.delete(row.id);
    }
  }

  private async fetchBytes(url: string): Promise<Uint8Array> {
    const res = await this.fetchFn(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (res.status === 403) {
      this.log.warn(
        'SECOP refused a download (403): pausing downloads for an hour',
      );
      this.blockedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
      throw new BlockedError();
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    for (;;) {
      const { done, value } = (await reader?.read()) ?? { done: true };
      if (done) break;
      size += value.length;
      if (size > MAX_PDF_BYTES) {
        await reader?.cancel();
        throw new TooLargeError();
      }
      parts.push(value);
    }
    return new Uint8Array(Buffer.concat(parts));
  }
}
