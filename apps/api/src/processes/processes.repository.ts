import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  cosineDistance,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { processes } from '../db/schema.js';
import type { ProcessRow } from '../secop/normalize.js';

/** Columns a re-sync overwrites. first_seen_at, embedding and embedded_hash are left alone. */
const SYNCED_COLUMNS = [
  'portfolioId',
  'contentKey',
  'entity',
  'entityCode',
  'department',
  'city',
  'reference',
  'description',
  'modality',
  'basePriceCop',
  'offerDeadline',
  'secopUrl',
  'unspscCode',
  'isOpen',
  'lastSeenAt',
] as const;

export type SearchFilters = {
  now: Date;
  departments: string[];
  minCop: number | null;
  maxCop: number | null;
};
/** Higher score is better. */
export type SearchHit = { id: string; contentKey: string; score: number };
// Matching reads up to 50 records per request; the 1024-float embedding and the tsvector are not needed after search.
const {
  embedding: _embedding,
  embeddedHash: _embeddedHash,
  search: _search,
  ...recordColumns
} = getTableColumns(processes);
export type ProcessRecord = Omit<
  typeof processes.$inferSelect,
  'embedding' | 'embeddedHash' | 'search'
>;

/** Open, not yet past deadline, and inside the department and price bounds; unknown values pass. */
function filterConditions(f: SearchFilters): SQL | undefined {
  return and(
    eq(processes.isOpen, true),
    gt(processes.offerDeadline, f.now),
    f.departments.length > 0
      ? or(
          isNull(processes.department),
          inArray(processes.department, f.departments),
        )
      : undefined,
    f.minCop === null
      ? undefined
      : or(
          isNull(processes.basePriceCop),
          gte(processes.basePriceCop, f.minCop),
        ),
    f.maxCop === null
      ? undefined
      : or(
          isNull(processes.basePriceCop),
          lte(processes.basePriceCop, f.maxCop),
        ),
  );
}

@Injectable()
export class ProcessesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Inserts new processes and refreshes known ones, marking them all open and seen at `seenAt`. */
  async upsertMany(rows: ProcessRow[], seenAt: Date): Promise<void> {
    if (rows.length === 0) return;
    await this.db
      .insert(processes)
      .values(
        rows.map((row) => ({
          ...row,
          isOpen: true,
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
        })),
      )
      .onConflictDoUpdate({
        target: processes.id,
        set: Object.fromEntries(
          SYNCED_COLUMNS.map((column) => [
            column,
            sql.raw(`excluded."${processes[column].name}"`),
          ]),
        ),
      });
  }

  countOpen(): Promise<number> {
    return this.db.$count(processes, eq(processes.isOpen, true));
  }

  /** Open processes still accepting offers, unlike `countOpen`, which the sync uses before closing stale ones. */
  countOpenAhead(now: Date): Promise<number> {
    return this.db.$count(
      processes,
      and(eq(processes.isOpen, true), gt(processes.offerDeadline, now)),
    );
  }

  /**
   * Closes open processes the sync has not seen since `seenAt`; returns how many.
   * With `onlyExpired`, closes just those whose offer deadline has also passed.
   */
  async closeNotSeenSince(seenAt: Date, onlyExpired = false): Promise<number> {
    const closed = await this.db
      .update(processes)
      .set({ isOpen: false })
      .where(
        and(
          eq(processes.isOpen, true),
          lt(processes.lastSeenAt, seenAt),
          onlyExpired ? lte(processes.offerDeadline, seenAt) : undefined,
        ),
      )
      .returning({ id: processes.id });
    return closed.length;
  }

  /** Full-text search: a row matches if it contains any term as a phrase; more matches rank higher. */
  async keywordSearch(
    terms: string[],
    filters: SearchFilters,
    limit: number,
  ): Promise<SearchHit[]> {
    const queries = terms
      .map((term) => term.trim())
      .filter((term) => term !== '')
      .map((term) => sql`phraseto_tsquery('spanish', ${term})`);
    if (queries.length === 0) return [];
    const query = sql`(${sql.join(queries, sql` || `)})`;
    const rank = sql`ts_rank_cd(${processes.search}, ${query})`.mapWith(Number);
    return this.db
      .select({
        id: processes.id,
        contentKey: processes.contentKey,
        score: rank,
      })
      .from(processes)
      .where(
        and(
          sql`numnode(${query}) > 0`,
          sql`${processes.search} @@ ${query}`,
          filterConditions(filters),
        ),
      )
      .orderBy(desc(rank), asc(processes.id))
      .limit(limit);
  }

  /** Nearest processes by cosine similarity (score = 1 - distance); rows without an embedding are skipped. */
  embeddingSearch(
    vector: number[],
    filters: SearchFilters,
    limit: number,
  ): Promise<SearchHit[]> {
    const distance = cosineDistance(processes.embedding, vector);
    return this.db
      .select({
        id: processes.id,
        contentKey: processes.contentKey,
        score: sql<number>`1 - (${distance})`.mapWith(Number),
      })
      .from(processes)
      .where(and(isNotNull(processes.embedding), filterConditions(filters)))
      .orderBy(asc(distance), asc(processes.id))
      .limit(limit);
  }

  /** Returns the processes in the order of `ids`; unknown ids are omitted. */
  async findByIds(ids: string[]): Promise<ProcessRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select(recordColumns)
      .from(processes)
      .where(inArray(processes.id, ids));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  }

  async findById(id: string): Promise<ProcessRecord | null> {
    const [row] = await this.db
      .select(recordColumns)
      .from(processes)
      .where(eq(processes.id, id));
    return row ?? null;
  }
}
