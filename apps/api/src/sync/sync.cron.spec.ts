import { Logger } from '@nestjs/common';
import type { EmbedPendingService } from '../embeddings/embed-pending.service.js';
import { SyncJob } from './sync.cron.js';
import type { SyncReport, SyncService } from './sync.service.js';

const REPORT: SyncReport = {
  fetched: 3,
  stored: 2,
  skipped: 1,
  closed: 0,
  sourceTruncated: false,
  startedAt: new Date('2026-11-15T10:00:00Z'),
  finishedAt: new Date('2026-11-15T10:00:05Z'),
};
const EMBEDDED = { embedded: 2, pending: 0 };

function setup(runSync: () => Promise<SyncReport>) {
  const sync = { runSync: vi.fn(runSync) };
  const embeddings = { run: vi.fn(() => Promise.resolve(EMBEDDED)) };
  const job = new SyncJob(
    sync as unknown as SyncService,
    embeddings as unknown as EmbedPendingService,
  );
  return { job, sync, embeddings };
}

describe('SyncJob', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('does not start a second run while one is in progress', async () => {
    let finish!: (report: SyncReport) => void;
    const { job, sync } = setup(
      () => new Promise<SyncReport>((resolve) => (finish = resolve)),
    );

    const first = job.handle();
    const second = job.handle();
    finish(REPORT);
    await Promise.all([first, second]);

    expect(sync.runSync).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('in progress'));
  });

  it('runs the sync, then the embeddings, and logs both as one JSON line', async () => {
    const { job, sync, embeddings } = setup(() => Promise.resolve(REPORT));

    await job.handle();

    expect(sync.runSync.mock.invocationCallOrder[0]).toBeLessThan(
      embeddings.run.mock.invocationCallOrder[0],
    );
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0] as string)).toEqual({
      sync: {
        ...REPORT,
        startedAt: '2026-11-15T10:00:00.000Z',
        finishedAt: '2026-11-15T10:00:05.000Z',
      },
      embeddings: EMBEDDED,
    });
  });

  it('logs a failed sync without throwing or embedding', async () => {
    const { job, embeddings } = setup(() =>
      Promise.reject(new Error('SECOP request failed with 500')),
    );

    await expect(job.handle()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(expect.stringContaining('500'));
    expect(embeddings.run).not.toHaveBeenCalled();
  });

  it('can run again after a failed run', async () => {
    const { job, sync } = setup(() => Promise.reject(new Error('boom')));
    await job.handle();
    sync.runSync.mockResolvedValueOnce(REPORT);

    await job.handle();

    expect(sync.runSync).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('runOnce rethrows a failed sync so the CLI can exit non-zero', async () => {
    const { job } = setup(() => Promise.reject(new Error('boom')));

    await expect(job.runOnce()).rejects.toThrow('boom');
  });
});
