import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  index,
  jsonb,
  integer,
  numeric,
  serial,
  pgTable,
  text,
  timestamp,
  vector,
} from 'drizzle-orm/pg-core';

export const EMBEDDING_DIMENSIONS = 1024;

const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

/** One SECOP II procurement process that is, or was, open for bids. */
export const processes = pgTable(
  'processes',
  {
    /** `id_del_proceso`, e.g. CO1.REQ.5892383. */
    id: text('id').primaryKey(),
    /** `id_del_portafolio`, e.g. CO1.BDOS.5775279: the key the documents datasets use. */
    portfolioId: text('portfolio_id'),
    /** Hash of entity + description + deadline; equal for the same notice published under several ids. */
    contentKey: text('content_key').notNull(),
    entity: text('entity').notNull(),
    department: text('department'),
    city: text('city'),
    reference: text('reference'),
    description: text('description').notNull(),
    modality: text('modality').notNull(),
    /** Null when SECOP reports no price or 0. */
    basePriceCop: bigint('base_price_cop', { mode: 'number' }),
    offerDeadline: timestamp('offer_deadline', {
      withTimezone: true,
    }).notNull(),
    secopUrl: text('secop_url'),
    /** Null when SECOP reports UNSPECIFIED, which is most open processes. */
    unspscCode: text('unspsc_code'),
    isOpen: boolean('is_open').notNull().default(true),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    /** sha1 of the text that produced `embedding`; a mismatch means it is stale. */
    embeddedHash: text('embedded_hash'),
    /** Spanish full-text index over reference and description; Postgres keeps it in sync. */
    search: tsvector('search').generatedAlwaysAs(
      sql`to_tsvector('spanish', coalesce(reference, '') || ' ' || description)`,
    ),
  },
  (table) => [
    index('processes_content_key_idx').on(table.contentKey),
    index('processes_search_idx').using('gin', table.search),
  ],
);

/** One production LLM call and what it cost; the monthly cap sums `costUsd`. */
export const llmCalls = pgTable(
  'llm_calls',
  {
    id: serial('id').primaryKey(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    model: text('model').notNull(),
    /** The request's `schemaName`. */
    purpose: text('purpose').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).notNull(),
  },
  (table) => [index('llm_calls_at_idx').on(table.at)],
);

/** Today's finished re-rank for one search, so repeating it costs no LLM call. */
export const matchCache = pgTable('match_cache', {
  /** sha256 of profile, Bogota day, limit and expand flag. */
  key: text('key').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  matches: jsonb('matches').$type<{ id: string; reason: string }[]>().notNull(),
});
