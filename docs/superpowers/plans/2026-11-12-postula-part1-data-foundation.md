# Postula Part 1: Data Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A NestJS service that syncs every biddable open SECOP II process into Postgres once a day, removes duplicates, closes processes that disappear, and embeds new or changed descriptions with BGE-M3. Later parts (matching, web, chat, budget, deploy) build on this.

**Architecture:** pnpm monorepo with `apps/api` (NestJS). Postgres + pgvector and Ollama run in Docker Compose; the API runs natively. The SECOP client is a thin wrapper over the Socrata SODA API with an injected `fetch`, so tests never hit the network. A daily cron and a CLI command both call one `SyncService.runSync()`.

**Tech Stack:** Node 22, pnpm 12, NestJS 12 (`@nestjs/schedule` for cron), Drizzle ORM 0.45 + drizzle-kit (pgvector `vector` column), Postgres 17 + pgvector (`pgvector/pgvector:pg17` image), Ollama with `bge-m3`, and the test runner that the Nest scaffold sets up.

**Spec:** `docs/superpowers/specs/2026-11-12-postula-design.md` (sections 3, 4.5, 5, 5.1).

**Out of this part (later plans):** contract-history sync, category list, matching, evals, web, chat, budget/degraded mode, deploy.

## Global Constraints

- Code, comments, docs in English; any user-facing text in Spanish.
- Never query the Socrata API live from user requests; only the sync talks to it.
- Every Socrata request sends the header `X-App-Token: $SOCRATA_APP_TOKEN` (when set) and `User-Agent: Postula/0.1 (+https://github.com/<owner>/postula)`. No browser impersonation.
- "Biddable" = `estado_de_apertura_del_proceso='Abierto'` AND `fecha_de_recepcion_de > <now in America/Bogota>` AND `modalidad_de_contratacion` NOT IN (`'Contratación directa'`, `'Solicitud de información a los Proveedores'`).
- Processes dataset id: `p6dx-8zbt`. Base URL: `https://www.datos.gov.co/resource/`.
- Embedding model `bge-m3`, dimension **1024**; embed text = description truncated to **1000** characters.
- Open source dependencies only. Docker only for Postgres and Ollama.
- Secrets only through `.env` (gitignored); `.env.example` committed.

## Review Focus

1. **Socrata timestamps have no timezone** (`floating_timestamp`, Colombian local time). Parse and compare them as America/Bogota, not UTC. Otherwise processes close 5 hours early or late. Test: Task 3, `parses deadline as Bogota time`.
2. **A sync that fails halfway must not close processes.** If any page fails, the run aborts before closing anything. Test: Task 5, `does not close anything when a page fails`.
3. **Ollama down or slow** must not break the sync. Processes are stored, embeddings stay pending, and the next run retries them. Test: Task 6, `leaves rows pending when the embedder throws`.
4. **Missing or odd fields** (no `precio_base`, `precio_base` like `"0"`, `urlproceso` as an object, or missing, blank description) must not crash normalization. Bad rows are skipped and counted, not thrown. Test: Task 3, `skips rows without id or description`, `handles missing optional fields`.
5. **Pagination ending exactly on a page boundary** (for example 1000 rows with page size 1000) must stop cleanly, without an infinite loop or a missed last page. Test: Task 4, `stops when a page is exactly full and the next is empty`.

---

## File Structure

```
postula/
  package.json                 # workspace root scripts
  pnpm-workspace.yaml
  docker-compose.yml           # postgres+pgvector, ollama
  .env.example
  scripts/data-checks/         # Task 1, throwaway shell checks
  docs/data-notes.md           # Task 1 findings
  apps/api/
    drizzle.config.ts
    drizzle/                   # generated migrations
    src/
      app.module.ts
      config.ts                # reads env once, typed
      db/db.module.ts          # provides DB (drizzle instance)
      db/schema.ts             # tables
      secop/secop.client.ts    # Socrata paging + filters
      secop/normalize.ts       # raw row -> ProcessRow, contentKey, Bogota time
      processes/processes.repository.ts
      sync/sync.service.ts
      sync/sync.cron.ts
      embeddings/embedder.ts   # Embedder interface + Ollama impl
      embeddings/embed-pending.service.ts
      cli/sync.ts              # `pnpm sync`
    test/fixtures/processes-page.json
```

---

### Task 1: Data checks (no product code)

The spec (section 7, step 1) says to answer three open questions before building on them. The answers go in `docs/data-notes.md`. Later parts read that file.

**Files:**
- Create: `scripts/data-checks/01-docs-join.sh`, `02-docs-latency.sh`, `03-contract-categories.sh`, `04-honest-download.sh`
- Create: `docs/data-notes.md`

- [ ] **Step 1: Docs → process join.** Take 20 biddable process ids from `p6dx-8zbt` and query `dmgg-8hin` with `$where=proceso in (...)`. Also try matching on the notice UID found in `urlproceso` (`noticeUID=CO1.NTC.…`), because the docs dataset `proceso` values seen so far look like `CO1.BDOS.…`. Record which field joins, and the match rate out of 20.
- [ ] **Step 2: Docs latency.** For the 20 processes, compare `fecha_de_publicacion_del` with the earliest `fecha_carga` of their documents. Record the median delay and how many have no documents yet.
- [ ] **Step 3: Contract categories.** On `jbjy-vk9h`, for contracts signed since `2025-01-01` in 3 departments (Bogotá D.C., Antioquia, Boyacá), count rows where `codigo_de_categoria_principal` is filled vs `UNSPECIFIED`/empty. Record the fill rate and the top 40 values with counts.
- [ ] **Step 4: Honest download.** Download one document URL with `User-Agent: Postula/0.1 (+https://github.com/<owner>/postula)`. Record the HTTP status. (A browser user agent got 200 and curl's default got 403 on 2026-11-12. The answer decides whether Part 4's chat relies on upload as the main path.)
- [ ] **Step 5: Write `docs/data-notes.md`** with one section per step: the command, the numbers, and a one-line conclusion. Any `$where` query that times out gets narrowed and noted.
- [ ] **Step 6: Commit**

```bash
git add scripts/data-checks docs/data-notes.md
git commit -m "docs: record SECOP data checks (doc join, latency, categories, download)"
```

---

### Task 2: Monorepo, Docker Compose, NestJS app, schema

**Files:**
- Create: root `package.json`, `pnpm-workspace.yaml` (`packages: ["apps/*"]`), `.gitignore` (node_modules, .env, dist), `.env.example`, `docker-compose.yml`
- Create: `apps/api` via `pnpm dlx @nestjs/cli new api --package-manager pnpm --skip-git` run inside `apps/`
- Create: `apps/api/src/config.ts`, `apps/api/src/db/db.module.ts`, `apps/api/src/db/schema.ts`, `apps/api/drizzle.config.ts`
- Test: `apps/api/src/db/schema.spec.ts`

**Interfaces:**
- Produces: `DB` injection token (a `NodePgDatabase<typeof schema>`), table `processes`, and `config: { databaseUrl: string; testDatabaseUrl: string; socrataAppToken: string | null; ollamaUrl: string; syncCron: string }`.

`docker-compose.yml` services:
- `db`: image `pgvector/pgvector:pg17`, port `5432:5432`, env `POSTGRES_USER=postula POSTGRES_PASSWORD=postula POSTGRES_DB=postula`, a named volume, and an init script that also creates the database `postula_test` and runs `CREATE EXTENSION IF NOT EXISTS vector` in both databases.
- `ollama`: image `ollama/ollama:0.12.6`, port `11434:11434`, named volume `ollama`.

`.env.example`: `DATABASE_URL=postgres://postula:postula@localhost:5432/postula`, `TEST_DATABASE_URL=…/postula_test`, `SOCRATA_APP_TOKEN=`, `OLLAMA_URL=http://localhost:11434`, `SYNC_CRON=0 5 * * *`.

`processes` table (Drizzle, in `schema.ts`):

| column | type | notes |
|---|---|---|
| `id` | text PK | `id_del_proceso` |
| `content_key` | text, indexed | see Task 3 |
| `entity` | text not null | |
| `department` / `city` | text null | |
| `reference` | text null | `nombre_del_procedimiento` |
| `description` | text not null | |
| `modality` | text not null | |
| `base_price_cop` | bigint null | `precio_base`; `0` stored as null |
| `offer_deadline` | timestamptz not null | |
| `secop_url` | text null | |
| `unspsc_code` | text null | null when `UNSPECIFIED` |
| `is_open` | boolean not null default true | |
| `first_seen_at` / `last_seen_at` | timestamptz not null | |
| `embedding` | vector(1024) null | |
| `embedded_hash` | text null | sha1 of the embed text that produced `embedding` |

- [ ] **Step 1: Write the failing test** `schema.spec.ts › migrates and round-trips a process row`. It connects to `TEST_DATABASE_URL`, runs migrations, inserts one row with a 1024-length embedding of `0.1`s, reads it back, and asserts that `id`, `offer_deadline` (same instant) and `embedding.length === 1024` match.
- [ ] **Step 2: Run** `docker compose up -d db && pnpm --filter api test -- schema`. Expected: FAIL (no schema/migration).
- [ ] **Step 3: Implement** `schema.ts`, `drizzle.config.ts`, `db.module.ts` (a global module providing `DB` from `config.databaseUrl`), and `config.ts` (reads the `.env` keys above and throws on a missing `DATABASE_URL`). Generate the migration with `pnpm --filter api drizzle-kit generate`.
- [ ] **Step 4: Run** `pnpm --filter api test -- schema`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(api): scaffold monorepo, compose, processes schema"
```

---

### Task 3: Normalize raw Socrata rows

**Files:**
- Create: `apps/api/src/secop/normalize.ts`, `apps/api/test/fixtures/processes-page.json` (about 8 real rows taken from the API, including one per Review Focus case 4: no `precio_base`, `precio_base: "0"`, missing `urlproceso`, blank description, and two rows with the same content but different ids)
- Test: `apps/api/src/secop/normalize.spec.ts`

**Interfaces:**
- Produces:
  - `type ProcessRow = { id: string; contentKey: string; entity: string; department: string | null; city: string | null; reference: string | null; description: string; modality: string; basePriceCop: number | null; offerDeadline: Date; secopUrl: string | null; unspscCode: string | null }`
  - `normalizeProcess(raw: Record<string, unknown>): ProcessRow | null`
  - `contentKey(entity: string, description: string, deadline: Date): string` (sha1 of `normalizeText(entity) | normalizeText(description) | deadline ISO`)
  - `normalizeText(s: string): string` (lowercase, accents stripped via NFKD, whitespace collapsed)
  - `parseBogota(floating: string): Date` (treats `2026-11-13T00:00:00.000` as UTC-5)
  - `bogotaNowFloating(now?: Date): string` (returns `YYYY-MM-DDTHH:mm:ss` in Bogota time, used in the SoQL filter)

Raw field → ProcessRow: `id_del_proceso`→id, `entidad`→entity, `departamento_entidad`, `ciudad_entidad`, `nombre_del_procedimiento`→reference, `descripci_n_del_procedimiento`→description, `modalidad_de_contratacion`→modality, `precio_base`, `fecha_de_recepcion_de`→offerDeadline, `urlproceso.url`→secopUrl, `codigo_principal_de_categoria`→unspscCode.

- [ ] **Step 1: Write the failing tests**
  - `parses deadline as Bogota time`: `parseBogota("2026-11-13T00:00:00.000").toISOString() === "2026-11-13T05:00:00.000Z"`
  - `bogotaNowFloating converts from UTC`: input `new Date("2026-11-13T03:00:00Z")` → `"2026-11-12T22:00:00"`
  - `skips rows without id or description`: returns `null`
  - `handles missing optional fields`: no `precio_base` → `basePriceCop === null`; `"0"` → `null`; missing `urlproceso` → `secopUrl === null`; `"UNSPECIFIED"` → `unspscCode === null`
  - `same content under different ids shares contentKey`: the two fixture rows → equal `contentKey`, different `id`
  - `normalizeText strips accents and case`: `"  Contratación   DIRECTA "` → `"contratacion directa"`
- [ ] **Step 2: Run** `pnpm --filter api test -- normalize`. Expected: FAIL.
- [ ] **Step 3: Implement** `normalize.ts`. Use `Intl`-free fixed arithmetic for Bogota (UTC-5, no daylight saving time). `node:crypto` for sha1.
- [ ] **Step 4: Run** `pnpm --filter api test -- normalize`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "feat(api): normalize SECOP process rows"` (add new files first).

---

### Task 4: SECOP client with paging

**Files:**
- Create: `apps/api/src/secop/secop.client.ts`
- Test: `apps/api/src/secop/secop.client.spec.ts`

**Interfaces:**
- Consumes: `bogotaNowFloating` (Task 3), `config.socrataAppToken`.
- Produces: `class SecopClient { constructor(fetchFn: typeof fetch = fetch, pageSize = 1000); fetchBiddable(now?: Date): AsyncGenerator<Record<string, unknown>[]> }`. It yields one raw page at a time and throws on any non-2xx response or network error.

Requests go to `${BASE}p6dx-8zbt.json` with `$where` (the Global Constraints filter, using `bogotaNowFloating(now)`), `$order=id_del_proceso`, `$limit=pageSize` and `$offset`, plus the headers from Global Constraints. The `$select` list is the raw fields from Task 3.

- [ ] **Step 1: Write the failing tests** (fake `fetchFn` that records calls and returns canned pages):
  - `sends the biddable filter and honest headers`: the first call's URL contains `estado_de_apertura_del_proceso='Abierto'`, both excluded modalities, and `fecha_de_recepcion_de > '2026-11-12T22:00:00'` (for `now = 2026-11-13T03:00:00Z`); the headers include `User-Agent` starting with `Postula/` and `X-App-Token` when set
  - `pages until a short page`: pages of 2, 2, 1 with `pageSize = 2` → 3 yields, offsets 0, 2, 4
  - `stops when a page is exactly full and the next is empty`: pages 2, 2, 0 → 2 yields, 3 calls
  - `throws on HTTP error`: a 500 response on page 2 → the generator rejects after yielding page 1
- [ ] **Step 2: Run** `pnpm --filter api test -- secop.client`. Expected: FAIL.
- [ ] **Step 3: Implement** `secop.client.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Socrata client for biddable processes`

---

### Task 5: Repository and sync service

**Files:**
- Create: `apps/api/src/processes/processes.repository.ts`, `apps/api/src/sync/sync.service.ts`
- Test: `apps/api/src/sync/sync.service.spec.ts` (integration, uses `TEST_DATABASE_URL`, truncates `processes` before each test)

**Interfaces:**
- Consumes: `DB`, `SecopClient.fetchBiddable`, `normalizeProcess`.
- Produces:
  - `ProcessesRepository.upsertMany(rows: ProcessRow[], seenAt: Date): Promise<void>` (on conflict by id: update all fields, set `is_open=true` and `last_seen_at=seenAt`, and leave `embedding`/`embedded_hash` alone)
  - `ProcessesRepository.closeNotSeenSince(seenAt: Date): Promise<number>` (sets `is_open=false` where `last_seen_at < seenAt` and `is_open`)
  - `SyncService.runSync(now?: Date): Promise<SyncReport>` with `type SyncReport = { fetched: number; stored: number; skipped: number; closed: number; startedAt: Date; finishedAt: Date }`

The sync collects all pages, then upserts in batches of 500, then closes processes not seen. Exact duplicate ids within one run are kept once (last one wins). If anything throws before the close step, nothing is closed and the error propagates.

- [ ] **Step 1: Write the failing tests** (fake `SecopClient` yielding fixture pages):
  - `stores normalized rows and counts skips`: fixture → `stored` = valid rows, `skipped` = invalid ones, and DB count matches
  - `same id twice in one run is stored once`
  - `closes processes that disappeared`: run 1 with A and B, run 2 with only A → B `is_open=false`, `closed === 1`
  - `does not close anything when a page fails`: run 1 with A and B; run 2 yields A then throws → rejects; B is still `is_open=true`
  - `re-sync keeps an existing embedding`: set an embedding on A, re-sync A with the same description → embedding unchanged
- [ ] **Step 2: Run** `pnpm --filter api test -- sync.service`. Expected: FAIL.
- [ ] **Step 3: Implement** repository and service, registered in a `SyncModule` imported by `AppModule`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): daily process sync with dedup and closing`

---

### Task 6: Embeddings for pending rows

**Files:**
- Create: `apps/api/src/embeddings/embedder.ts`, `apps/api/src/embeddings/embed-pending.service.ts`
- Test: `apps/api/src/embeddings/embed-pending.service.spec.ts` (integration with the test DB and a fake `Embedder`)

**Interfaces:**
- Produces:
  - `interface Embedder { embed(texts: string[]): Promise<number[][]> }` and `class OllamaEmbedder implements Embedder`. It POSTs to `${OLLAMA_URL}/api/embed` with `{ model: "bge-m3", input: texts }` and returns `embeddings`. A 5-minute timeout per call.
  - `embedText(description: string): string` (first 1000 characters)
  - `EmbedPendingService.run(batchSize = 64): Promise<{ embedded: number; pending: number }>`. Pending means `is_open AND (embedded_hash IS NULL OR embedded_hash <> sha1(embedText(description)))`. Each batch is written as it completes. If the embedder throws, the run stops, returns the counts so far, and logs the error without rethrowing.
- Later parts consume `Embedder` to embed the profile query live.

- [ ] **Step 1: Write the failing tests**
  - `embeds pending rows and stores the hash`: 3 open rows → `embedded === 3`; `embedded_hash` is set; the vectors have length 1024
  - `skips rows whose text has not changed`: a second run → `embedded === 0`
  - `re-embeds when the description changes`
  - `ignores closed processes`
  - `leaves rows pending when the embedder throws`: the fake throws on batch 2 with `batchSize = 2` and 4 rows → `embedded === 2`, `pending === 2`, no throw
- [ ] **Step 2: Run** `pnpm --filter api test -- embed-pending`. Expected: FAIL.
- [ ] **Step 3: Implement** both files and an `EmbeddingsModule` that provides `Embedder` as `OllamaEmbedder`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): embed pending process descriptions with bge-m3`

---

### Task 7: Cron, CLI and a real end-to-end run

**Files:**
- Create: `apps/api/src/sync/sync.cron.ts`, `apps/api/src/cli/sync.ts`
- Modify: `apps/api/package.json` (script `"sync": "ts-node src/cli/sync.ts"`, or the scaffold's equivalent), root `package.json` (`"sync": "pnpm --filter api sync"`)
- Create: `README.md` (setup only: prerequisites, `cp .env.example .env`, `docker compose up -d`, `docker compose exec ollama ollama pull bge-m3`, `pnpm install`, migrate, `pnpm sync`, `pnpm test`)

**Interfaces:**
- Consumes: `SyncService.runSync`, `EmbedPendingService.run`.
- Produces: `SyncJob.handle()`, which runs on `config.syncCron` with time zone `America/Bogota` and calls `runSync()` then `run()`. It skips if a run is already in progress, and logs the `SyncReport` and embed counts as one JSON line. The CLI does the same once and exits non-zero on sync failure.

- [ ] **Step 1: Write the failing test** `sync.cron.spec.ts › does not start a second run while one is in progress`. Call `handle()` twice without awaiting, using a fake `runSync` that resolves later → `runSync` is called once.
- [ ] **Step 2: Run** `pnpm --filter api test -- sync.cron`. Expected: FAIL.
- [ ] **Step 3: Implement** `sync.cron.ts` (`@nestjs/schedule` `@Cron` with `timeZone: 'America/Bogota'`) and `cli/sync.ts` (creates the Nest application context, runs once, closes).
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all tests PASS.
- [ ] **Step 5: Real run.** `docker compose up -d && pnpm sync`. Expected: a JSON log line with `fetched` in the low thousands (about 3,400 on 2026-11-12) and `skipped` small. Then `psql $DATABASE_URL -c "select count(*), count(distinct content_key), count(embedding) from processes where is_open"`. Expected: the counts are consistent with the log. The first embedding pass takes about 15 minutes on CPU (measured). Run `pnpm sync` a second time and expect `embedded: 0` and `closed` near 0.
- [ ] **Step 6: Commit** `feat(api): daily sync cron and CLI; setup README`
