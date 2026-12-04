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

import type { EntityHistory } from '../history/secop-contracts.client.js';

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
    /** SECOP `codigo_entidad`: the key to the entity's past contracts. */
    entityCode: text('entity_code'),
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

/** A file of a process: listed from SECOP's documents datasets, or uploaded by one browser. */
export const documents = pgTable(
  'documents',
  {
    /** SECOP `id_documento`, or `upload:<sha256 of the file>:<clientId>` for uploads. */
    id: text('id').primaryKey(),
    /** The process's `portfolio_id`, which the documents datasets are keyed by. */
    portfolioId: text('portfolio_id').notNull(),
    name: text('name').notNull(),
    /** Lower case, without the dot. */
    extension: text('extension').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
    /** Null for uploads. */
    url: text('url'),
    source: text('source').$type<'secop' | 'upload'>().notNull(),
    /** Set only for uploads: the anonymous browser that owns the file. */
    clientId: text('client_id'),
    status: text('status').$type<DocumentStatus>().notNull().default('listed'),
    pages: integer('pages'),
    error: text('error'),
    listedAt: timestamp('listed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('documents_portfolio_idx').on(table.portfolioId)],
);

export type DocumentStatus =
  | 'listed'
  | 'pending'
  | 'parsed'
  | 'no-text'
  | 'failed'
  | 'too-large'
  | 'unsupported'
  /** A listed PDF the per-process cap left unread. */
  | 'skipped'
  /** SECOP refused the download (its firewall answers 403); tried again on a later visit. */
  | 'blocked';

/** When a process's SECOP document list was last fetched, even if it was empty or the call failed. */
export const documentListings = pgTable('document_listings', {
  portfolioId: text('portfolio_id').primaryKey(),
  listedAt: timestamp('listed_at', { withTimezone: true }),
  failedAt: timestamp('failed_at', { withTimezone: true }),
});

/** An entity's cached contract summary; `failedAt` backs off retries and the last good `summary` is kept. */
export const entityHistories = pgTable('entity_histories', {
  entityCode: text('entity_code').primaryKey(),
  summary: jsonb('summary').$type<EntityHistory>(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }),
  failedAt: timestamp('failed_at', { withTimezone: true }),
});

/** A page-numbered slice of a document's text, searchable in Spanish. */
export const documentChunks = pgTable(
  'document_chunks',
  {
    id: serial('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    /** 1-based. */
    page: integer('page').notNull(),
    /** Position across the whole document. */
    ord: integer('ord').notNull(),
    text: text('text').notNull(),
    search: tsvector('search').generatedAlwaysAs(
      sql`to_tsvector('spanish', text)`,
    ),
  },
  (table) => [
    index('document_chunks_document_idx').on(table.documentId),
    index('document_chunks_search_idx').using('gin', table.search),
  ],
);
