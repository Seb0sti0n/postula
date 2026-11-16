# Postula Part 2: Categories, Eval Set and Matching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Given a company profile, return a ranked list of biddable processes with a one-line reason each, and prove how good that list is with an eval that runs offline on a frozen snapshot.

**Architecture:** Matching lives in `apps/api` next to the sync. Retrieval is two Postgres queries over the `processes` table (Spanish full-text search and pgvector cosine distance), fused into about 50 candidates; an LLM then re-ranks them and writes the reasons. Every LLM and embedding call goes through a small interface with a file cache, so the eval replays recorded answers and needs no API key, no Ollama and no network. The eval set is a frozen copy of the open processes, about 30 sample companies, and relevance labels produced by a stronger LLM judge that the owner spot-checks.

**Tech Stack:** what Part 1 set up (Node 22, pnpm 12, NestJS 12 ESM, Vitest 4, Drizzle 0.45, Postgres + pgvector, Ollama `bge-m3`), plus Vercel AI SDK (`ai` 7.x, `@ai-sdk/anthropic` 4.x) and `zod` 4.x. These three are newer than most training data: read the installed package's docs under `node_modules` before using an API from memory.

**Spec:** `docs/superpowers/specs/2026-11-12-postula-design.md` (sections 4.1, 4.2, 4.3, 5, 5.1, 5.2). Data facts: `docs/data-notes.md`.

**Out of this part (later plans):** HTTP endpoints and streaming, web app, accounts, per-process chat, contract-history sync, budget cap and per-user limits, deploy.

## Preconditions and owner checkpoints

- **Tasks 1–3 need nothing new.** They run on fixtures, the test database and the contracts dataset.
- **Task 4 onwards needs a real sync** (Part 1, Task 7, step 5). On 2026-11-15 the source dataset was truncated, so that run was still pending. Do not freeze a snapshot from fixture data.
- The executor stops and asks the owner at these points, and nowhere else:
  1. **Task 1:** the owner reads the category list (Spanish product content) before it is committed.
  2. **Task 6:** the owner provides `ANTHROPIC_API_KEY` and approves the judging spend after seeing the estimated token count.
  3. **Task 6:** the owner fills in the review sheet (40 rows, about 20 minutes).
  4. **Task 10:** the CI workflow cannot run until the owner creates the GitHub repo. Do not create it or push.

## Global Constraints

- Code, comments and docs in English. Every string a user will read (category names, reasons) in Spanish.
- Matching never calls Socrata and never reads process documents. It reads only the `processes` table and the profile.
- A process may be shown only if `is_open` AND `offer_deadline > now`. `now` is always a parameter, never read from the clock inside a query, so the eval can pin it to the snapshot time.
- The same notice under several ids (equal `content_key`) appears at most once in any result.
- The LLM is reached only through the AI SDK and only through the `Llm` interface (Task 5). Default re-rank model `claude-haiku-5-5`; judge model `claude-opus-5-5`. Both come from config.
- **Matching works with no API key and when the LLM fails:** it returns the retrieval order, no reasons, and `degraded: true`.
- Candidates sent to the re-ranker: **50**. Results measured: top **15**.
- The eval is reproducible: same snapshot, same profiles, same labels, same metric definitions, pinned `now`. A recorded answer missing from the cache is an error when offline, never a silent live call.
- Open source dependencies only. Secrets only through `.env`.
- Run one test file with `pnpm --filter api test <name>` (no `--`; pnpm 12 forwards it and the whole suite runs).

## Review Focus

1. **The snapshot ages.** Its deadlines are in the past a few weeks after freezing, so any query using the real clock returns nothing and every metric silently becomes 0. Expected: the eval passes `now = frozenAt`. Test: Task 2 `only returns processes whose deadline is after now`; Task 7 `runs every query at the snapshot time`.
2. **The LLM answers with ids that are not candidates, repeats ids, or returns nothing usable.** Expected: unknown and repeated ids are dropped, and a failed call falls back to retrieval order with `degraded: true`. Test: Task 8 `drops ids that were not candidates`, `falls back to retrieval order when the LLM throws`.
3. **Free text with search-syntax characters or no usable words** (`"C&A (S.A.S) | redes: 5G!"`, `"   "`, `"de la y"`). Expected: no SQL or tsquery error; an empty query returns no keyword hits. Test: Task 2 `survives punctuation and operators in terms`, `returns nothing for terms with no searchable words`.
4. **Rows with gaps**: no embedding yet, no price, no department. Expected: found by keywords even without an embedding; a price or department filter keeps rows where that field is unknown. Test: Task 2 `keeps rows with unknown price or department when filtering`, `keyword search finds rows that have no embedding`.
5. **A fork or CI run with no secrets.** Expected: the eval runs entirely from recorded files; a missing recording fails with a message naming the command that records it. Test: Task 5 `offline miss throws LlmCacheMissError naming the record command`.

---

## File Structure

```
apps/api/
  src/
    categories/categories.json        # Task 1: ~40 categories (data)
    categories/categories.ts          # Category type, CATEGORIES, getCategory
    processes/processes.repository.ts # + keywordSearch, embeddingSearch, findByIds (Task 2)
    matching/profile.ts               # CompanyProfile + zod schema (Task 3)
    matching/search-terms.ts          # profile -> keyword terms, embedding query text
    matching/fusion.ts                # reciprocal rank fusion + content_key collapse
    matching/rerank.ts                # LLM re-rank with reasons (Task 8)
    matching/expand.ts                # LLM search-term expansion (Task 9)
    matching/matching.service.ts      # retrieve(), match()
    matching/matching.module.ts
    llm/llm.ts                        # Llm interface, AiSdkLlm (Task 5)
    llm/file-cached-llm.ts
    embeddings/file-cached-embedder.ts
    evals/snapshot.ts                 # freeze / load (Task 4)
    evals/judge.ts                    # pooled judging -> qrels (Task 6)
    evals/metrics.ts                  # precision, recall, unjudged (Task 7)
    evals/runner.ts                   # configs x profiles -> report
    cli/eval.ts                       # `pnpm eval <freeze|judge|review|run>`
  evals/                              # data, all committed
    snapshot/processes.jsonl.gz, snapshot/meta.json
    profiles.json, qrels.json, owner-review.csv, agreement.json, baseline.json
    cache/llm/*.json, cache/embeddings/*.json
scripts/data-checks/05-category-families.sh
.github/workflows/ci.yml
```

---

### Task 1: Category list

Spec 4.2: about 40 common public-procurement categories, each with a curated keyword set and mapped to UNSPSC families, separating kinds of business that share vocabulary.

**Files:**
- Create: `scripts/data-checks/05-category-families.sh`, `apps/api/src/categories/categories.json`, `apps/api/src/categories/categories.ts`
- Modify: `docs/data-notes.md` (new section 5)
- Test: `apps/api/src/categories/categories.spec.ts`

**Interfaces:**
- Produces: `type Category = { id: string; name: string; description: string; unspscFamilies: string[]; keywords: string[] }`, `CATEGORIES: readonly Category[]`, `getCategory(id: string): Category` (throws on an unknown id).
  - `id`: kebab-case ASCII, stable forever (profiles and eval files store it).
  - `name`: Spanish, as shown in the picker. `description`: one Spanish sentence saying what the business does **and what it does not** (the re-ranker and the judge read it).
  - `unspscFamilies`: 4-digit strings (segment + family, e.g. `"8111"`). `keywords`: 8–20 Spanish search phrases, lowercase, with correct accents.

- [ ] **Step 1: Rank families.** `05-category-families.sh` (same style as the other checks; source `common.sh`) queries contracts `jbjy-vk9h` signed since `2025-01-01` whose `modalidad_de_contratacion` is one of: `Mínima cuantía`, `Selección Abreviada de Menor Cuantía`, `Selección abreviada subasta inversa`, `Concurso de méritos abierto`, `Licitación pública`, `Licitación pública Obra Publica`, `Contratación régimen especial (con ofertas)`, `Licitación Pública Acuerdo Marco de Precios`, `Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes`. Group by `codigo_de_categoria_principal`, then in `jq` roll codes up to the family (characters 4–7 of `V1.80111600`) and print the top 80 families by contract count with their share. Record the command and the table in `docs/data-notes.md`.
- [ ] **Step 2: Write the failing test** `categories.spec.ts`:
  - `has between 30 and 50 categories with unique ids`
  - `every category is complete`: `id` matches `/^[a-z0-9]+(-[a-z0-9]+)*$/`; `name` and `description` non-empty; `unspscFamilies` non-empty, each `/^\d{4}$/`; 8 ≤ `keywords.length` ≤ 20
  - `no keyword repeats across categories after normalizeText` (a shared keyword means two categories are not separated)
  - `separates the kinds of business the spike confused`: ids `desarrollo-software` and `licencias-software` both exist, as do `distribucion-medicamentos` and `servicios-salud`
  - `getCategory throws on an unknown id`
- [ ] **Step 3: Run** `pnpm --filter api test categories`. Expected: FAIL.
- [ ] **Step 4: Write `categories.json` and `categories.ts`.** Draft the categories from the Step 1 ranking: cover the families that carry the most competitive contracts, merge families a pyme would see as one business, and split families that hide two kinds of business. Keywords are phrases a contracting entity writes in a process description, not UNSPSC titles.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Owner checkpoint 1.** Show the owner the list as a table (name, description, keywords). Apply their changes, re-run the test.
- [ ] **Step 7: Commit** `feat(api): procurement category list with keyword sets`

---

### Task 2: Keyword and embedding search

**Files:**
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/processes/processes.repository.ts`
- Create: migration `apps/api/drizzle/0001_*.sql` (via `pnpm --filter api db:generate`)
- Test: `apps/api/src/processes/processes.search.spec.ts` (integration, `openTestDb()`)

**Interfaces:**
- Consumes: `Db`, `processes`, `openTestDb` (Part 1).
- Produces, on `ProcessesRepository`:
  - `type SearchFilters = { now: Date; departments: string[]; minCop: number | null; maxCop: number | null }`
  - `type SearchHit = { id: string; contentKey: string; score: number }` (higher score is better)
  - `type ProcessRecord = typeof processes.$inferSelect`
  - `keywordSearch(terms: string[], filters: SearchFilters, limit: number): Promise<SearchHit[]>`
  - `embeddingSearch(vector: number[], filters: SearchFilters, limit: number): Promise<SearchHit[]>`
  - `findByIds(ids: string[]): Promise<ProcessRecord[]>` (returned in the order of `ids`; unknown ids are omitted)

Decisions:
- New column `search tsvector GENERATED ALWAYS AS (to_tsvector('spanish', coalesce(reference, '') || ' ' || description)) STORED`, with a GIN index. No `unaccent` extension: Postgres's Spanish stemmer already maps `construcción`, `construccion` and `construcciones` to one stem (checked on 2026-11-15). The known gap is `-ería` words written without the accent (`papeleria`), which Task 3 covers by searching both spellings.
- Keyword query: one `phraseto_tsquery('spanish', $term)` per term, with the term as a bound parameter, combined with `||`. Never build tsquery text by hand. Score: `ts_rank_cd(search, query)`. Ties break on `id`.
- Embedding query: rows with `embedding IS NOT NULL`, ordered by cosine distance (`<=>`); `score = 1 - distance`. No vector index (a few thousand rows).
- Filters, shared by both: `is_open AND offer_deadline > now`; departments: empty list means no filter, otherwise `department IS NULL OR department = ANY(...)`; price: each bound applies only when given, and rows with `base_price_cop IS NULL` always pass.

- [ ] **Step 1: Write the failing tests** (seed rows directly, as `embed-pending.service.spec.ts` does):
  - `finds a process by a phrase in its description`
  - `matches accented and unaccented spellings`: description `ADQUISICION DE VEHICULOS`, term `adquisición de vehículos` → found
  - `matches singular and plural`: description `construcciones`, term `construcción` → found
  - `ranks a row matching more terms first`
  - `survives punctuation and operators in terms`: terms `["C&A (S.A.S) | redes: 5G!", "a'b", "\\"]` → resolves, no throw
  - `returns nothing for terms with no searchable words`: `[]`, `["   "]`, `["de la y"]` → `[]`
  - `only returns processes whose deadline is after now`: deadline `2026-12-01T15:00Z`; `now = 2026-11-30` → found; `now = 2026-12-02` → not found
  - `ignores closed processes`
  - `keeps rows with unknown price or department when filtering`: filter `departments: ['Antioquia'], maxCop: 100_000_000` returns the Antioquia row at 50M, the row with null department and the row with null price; not the Meta row, not the 500M row
  - `keyword search finds rows that have no embedding`
  - `embedding search orders by cosine similarity and skips rows without an embedding`: three rows with unit vectors along different axes
  - `findByIds keeps the requested order and omits unknown ids`
- [ ] **Step 2: Run** `pnpm --filter api test processes.search`. Expected: FAIL.
- [ ] **Step 3: Implement** the column, the migration and the three methods. Run `pnpm db:migrate` for the development database.
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS (the Part 1 specs too).
- [ ] **Step 5: Commit** `feat(api): full-text and vector search over processes`

---

### Task 3: Profile, search terms and candidate retrieval

**Files:**
- Create: `apps/api/src/matching/profile.ts`, `search-terms.ts`, `fusion.ts`, `matching.service.ts`, `matching.module.ts`
- Modify: `apps/api/src/app.module.ts` (import `MatchingModule`), `apps/api/package.json` (add `zod`)
- Test: `apps/api/src/matching/profile.spec.ts`, `search-terms.spec.ts`, `fusion.spec.ts`, `matching.service.spec.ts` (integration, fake `Embedder`)

**Interfaces:**
- Consumes: `CATEGORIES`, `getCategory` (Task 1); `keywordSearch`, `embeddingSearch`, `findByIds`, `SearchHit`, `ProcessRecord` (Task 2); `Embedder`, `EMBEDDER`, `embedText` (Part 1); `normalizeText` (Part 1).
- Produces:
  - `type CompanyProfile = { categoryIds: string[]; description: string; departments: string[]; minCop: number | null; maxCop: number | null }`
  - `companyProfileSchema` (zod): 1–3 distinct known category ids; `description` trimmed, at most 1000 characters, may be empty; `minCop`/`maxCop` non-negative integers or null, and `minCop <= maxCop` when both are set.
  - `keywordTerms(profile: CompanyProfile, extraTerms: string[] = []): string[]`: the selected categories' keywords, then the words of the free text longer than 3 letters, then `extraTerms`; each term also in its `normalizeText` spelling when that differs; no duplicates.
  - `embeddingQuery(profile: CompanyProfile): string`: the selected category names joined with `, `, then `. `, then the description; passed through `embedText`.
  - `fuse(lists: SearchHit[][], limit: number, k = 60): SearchHit[]`: reciprocal rank fusion (`score = Σ 1 / (k + rank)`, rank starting at 1); hits with the same `contentKey` count as one item and keep the id that ranked best.
  - `type RetrievalMode = 'keywords' | 'embeddings' | 'hybrid'`
  - `class MatchingService { constructor(repository: ProcessesRepository, embedder: Embedder) }` (the embedder injected with `EMBEDDER`). The eval builds it by hand on its own connection, so it must not depend on anything else from Nest.
  - `MatchingService.retrieve(profile: CompanyProfile, options?: { now?: Date; mode?: RetrievalMode; limit?: number; extraTerms?: string[] }): Promise<ProcessRecord[]>`. Defaults: `now = new Date()`, `mode = 'hybrid'`, `limit = 50`. Each search asks for `limit` hits; `hybrid` fuses the two lists.

- [ ] **Step 1: Write the failing tests**
  - `profile.spec.ts`: `accepts a minimal profile`; `rejects no categories, four categories, a repeated or unknown category`; `rejects minCop above maxCop`; `trims the description and rejects more than 1000 characters`
  - `search-terms.spec.ts`: `starts with the category keywords`; `adds free-text words longer than three letters`; `adds the unaccented spelling of accented terms` (`papelería` → also `papeleria`); `has no duplicates`; `embeddingQuery joins category names and the description`
  - `fusion.spec.ts`: `an id in both lists outranks ids in one`; `collapses hits that share a contentKey, keeping the better-ranked id`; `respects the limit`; `returns [] for empty lists`
  - `matching.service.spec.ts`: `hybrid returns keyword-only and embedding-only hits`; `keywords mode does not call the embedder`; `applies the profile's departments and budget`; `passes now through, so a pinned time finds processes whose deadline has since passed`; `never returns two processes with the same content_key`; `returns full process records in rank order`
- [ ] **Step 2: Run** `pnpm --filter api test matching`. Expected: FAIL.
- [ ] **Step 3: Implement** the five files.
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(api): candidate retrieval from a company profile`

---

### Task 4: Frozen snapshot and recorded embeddings

Precondition: the development database holds a real sync with every open row embedded (`pnpm sync` reports `pending: 0`), and the owner has settled the open question in `docs/data-notes.md` about which contracting methods count as biddable. The snapshot bakes that filter in; changing it later means freezing and judging again.

**Files:**
- Create: `apps/api/src/evals/snapshot.ts`, `apps/api/src/embeddings/file-cached-embedder.ts`, `apps/api/src/cli/eval.ts`
- Create (data): `apps/api/evals/snapshot/processes.jsonl.gz`, `apps/api/evals/snapshot/meta.json`
- Modify: `apps/api/package.json` (`"eval": "nest build && node dist/cli/eval.js"`), root `package.json` (`"eval": "pnpm --filter api eval"`)
- Test: `apps/api/src/evals/snapshot.spec.ts`, `apps/api/src/embeddings/file-cached-embedder.spec.ts`

**Interfaces:**
- Produces:
  - `freezeSnapshot(db: Db, dir: string, now: Date): Promise<{ count: number }>`: writes every row with `is_open AND offer_deadline > now AND embedding IS NOT NULL`, one JSON object per line, gzip-compressed, ordered by `id`; the embedding as base64 of its `Float32Array` bytes. Writes `meta.json` `{ frozenAt, count }`. Throws if any open row has no embedding.
  - `loadSnapshot(db: Db, dir: string): Promise<{ frozenAt: Date; count: number }>`: empties `processes` and inserts the snapshot (`is_open = true`, `first_seen_at = last_seen_at = frozenAt`).
  - `class FileCachedEmbedder implements Embedder { constructor(inner: Embedder | null, dir: string) }`: one file per text, named by the sha256 of `bge-m3` + the text. A hit never calls `inner`. A miss calls `inner` and writes the file; with `inner === null` it throws `EmbeddingCacheMissError`.
  - CLI `pnpm eval freeze`: freezes from `DATABASE_URL` into `apps/api/evals/snapshot` and prints the count and file size.
- The eval CLI does not start `AppModule`. It opens `TEST_DATABASE_URL` itself, loads the snapshot there, and builds `ProcessesRepository` and `MatchingService` by hand with the cached embedder (and, from Task 8, the cached LLM). Data files are found from the compiled file's location (`import.meta.dirname`, two levels up, then `evals/`).
- The eval always loads the snapshot into `TEST_DATABASE_URL`. `// shortcut: the eval shares the test database, so do not run tests and evals at the same time; give it its own database if that starts to hurt.`

- [ ] **Step 1: Write the failing tests**
  - `snapshot.spec.ts`: `round-trips rows including the embedding` (freeze 3 seeded rows to a temp dir, load, compare every column and the 1024 floats within 1e-6); `skips closed and expired rows`; `throws when an open row has no embedding`; `load replaces what was in the table`
  - `file-cached-embedder.spec.ts`: `calls the inner embedder once per new text and reuses the file`; `preserves the order of a mixed hit-and-miss batch`; `offline miss throws EmbeddingCacheMissError`
- [ ] **Step 2: Run** `pnpm --filter api test snapshot file-cached-embedder`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Freeze.** `pnpm eval freeze`. Expected: a count equal to the open, unexpired rows in the database, and a file of roughly 4–6 KB per row. Record both in `docs/data-notes.md`.
- [ ] **Step 6: Commit** `feat(api): frozen process snapshot for evals` (the data files are part of this commit)

---

### Task 5: LLM interface with a file cache

**Files:**
- Create: `apps/api/src/llm/llm.ts`, `apps/api/src/llm/file-cached-llm.ts`, `apps/api/src/llm/llm.module.ts`
- Modify: `apps/api/src/config.ts`, `.env.example`, `apps/api/package.json` (add `ai`, `@ai-sdk/anthropic`)
- Test: `apps/api/src/llm/file-cached-llm.spec.ts`, `apps/api/src/config.spec.ts`

**Interfaces:**
- Produces:
  - `type LlmRequest<T> = { model: string; system: string; prompt: string; schema: z.ZodType<T>; schemaName: string }`
  - `type LlmResult<T> = { object: T; usage: { inputTokens: number; outputTokens: number } }`
  - `interface Llm { generateObject<T>(request: LlmRequest<T>): Promise<LlmResult<T>> }` and the injection token `LLM`.
  - `class AiSdkLlm implements Llm`: structured output through the AI SDK with the Anthropic provider. Temperature 0. The only file that imports `ai` or `@ai-sdk/anthropic`.
  - `class FileCachedLlm implements Llm { constructor(inner: Llm | null, dir: string) }`: one JSON file per request, named by the sha256 of `model`, `system`, `prompt` and `schemaName`; it stores the object and the usage. A hit is re-validated against `schema`. With `inner === null`, a miss throws `LlmCacheMissError` whose message contains `pnpm eval judge` and `pnpm eval run --record`.
  - `config.anthropicApiKey: string | null` (`ANTHROPIC_API_KEY`, empty means null), `config.rerankModel` (`RERANK_MODEL`, default `claude-haiku-5-5`), `config.judgeModel` (`JUDGE_MODEL`, default `claude-opus-5-5`).
  - `LlmModule` provides `LLM` as `AiSdkLlm` when there is a key and as `null` when there is not.

- [ ] **Step 1: Write the failing tests**
  - `file-cached-llm.spec.ts` (fake inner `Llm`, temp dir): `calls the inner LLM once and replays the answer`; `a different prompt, model or system is a different entry`; `returns the recorded usage on a hit`; `offline miss throws LlmCacheMissError naming the record command`; `a recorded answer that no longer fits the schema is a miss`
  - `config.spec.ts`: `treats an empty Anthropic key as no key`; `defaults the rerank and judge models`
- [ ] **Step 2: Run** `pnpm --filter api test file-cached-llm config`. Expected: FAIL.
- [ ] **Step 3: Implement.** Check the AI SDK 7 structured-output API in the installed package before writing `AiSdkLlm`.
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(api): LLM interface with recorded answers`

---

### Task 6: Sample companies and relevance labels

**Files:**
- Create: `apps/api/src/evals/judge.ts`; data `apps/api/evals/profiles.json`, `qrels.json`, `owner-review.csv`, `agreement.json`, `cache/embeddings/*`
- Modify: `apps/api/src/cli/eval.ts` (subcommands `judge`, `review`)
- Test: `apps/api/src/evals/judge.spec.ts`, `apps/api/src/evals/profiles.spec.ts`

**Interfaces:**
- Consumes: `MatchingService.retrieve` (Task 3), `loadSnapshot`, `FileCachedEmbedder` (Task 4), `Llm`, `config.judgeModel` (Task 5).
- Produces:
  - `type EvalProfile = CompanyProfile & { id: string; name: string }`; `profiles.json` holds **30** of them. Every category in Task 1 is used by at least one profile; no profile sets departments or a budget (those filters are tested in Task 2, and they would shrink the pools).
  - `type Qrels = Record<string, Record<string, { relevant: boolean; rationale: string }>>` (profile id → process id).
  - `poolFor(matching: MatchingService, profile: EvalProfile, now: Date): Promise<ProcessRecord[]>`: the union, by id, of the top 30 `keywords`, top 30 `embeddings` and top 50 `hybrid`.
  - `judgePool(llm: Llm, model: string, profile: EvalProfile, pool: ProcessRecord[], known: Qrels[string]): Promise<Qrels[string]>`: judges only the processes not in `known`, 10 per call, and returns `known` plus the new labels.
- The judge's criterion, verbatim in its system prompt: *"Relevant means this company could realistically bid on this process as the main supplier, given what it sells. A process that only shares words with the company's business, or that needs a different kind of business, is not relevant."* The judge sees the profile (category names and descriptions, free text) and the process (entity, reference, description up to 2000 characters, contracting method, price). It never sees which method retrieved the process.
- A judge answer must contain each requested process id exactly once; otherwise that batch is retried once and then the run fails.

- [ ] **Step 1: Write the failing tests**
  - `profiles.spec.ts`: `has 30 profiles with unique ids that pass companyProfileSchema`; `uses every category at least once`; `sets no departments or budget`
  - `judge.spec.ts` (fake `Llm`, fake `MatchingService`): `pools the union of the three retrievals without duplicates`; `judges only pairs that have no label yet`; `sends at most 10 processes per call`; `retries a batch whose answer misses an id, then fails`; `keeps existing labels untouched`
- [ ] **Step 2: Run** `pnpm --filter api test profiles judge`. Expected: FAIL.
- [ ] **Step 3: Implement** `judge.ts`, write `profiles.json` (fictional small companies, varied in size and specificity, free text in the voice of an owner describing the business), and add the CLI subcommands:
  - `pnpm eval judge --estimate`: loads the snapshot, builds every pool (recording the profile embeddings), and prints pairs to judge, calls, and estimated input tokens. Spends nothing.
  - `pnpm eval judge`: judges and writes `qrels.json` after each profile, so a failed run resumes.
  - `pnpm eval review`: writes `owner-review.csv` with 40 pairs chosen with a fixed seed, 20 judged relevant and 20 not, in shuffled order. Columns: profile name, what it sells, process entity, process description, `owner_relevant` (blank). The judge's verdict is not in the file.
  - `pnpm eval review --score`: reads the filled sheet and writes `agreement.json` `{ rows, agreed, agreement }`.
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: Owner checkpoint 2.** Run `pnpm eval judge --estimate`, show the owner the numbers, and get the key and the go-ahead. Then run `pnpm eval judge`.
- [ ] **Step 6: Owner checkpoint 3.** Run `pnpm eval review`; the owner fills `owner_relevant` with `si`/`no`; run `pnpm eval review --score`. Expected: agreement of at least **0.80**. Below that, read the disagreements with the owner, fix the criterion or the profiles, re-judge and repeat before going on.
- [ ] **Step 7: Commit** `feat(api): eval companies and judged relevance labels`

---

### Task 7: Metrics, runner and the first numbers

**Files:**
- Create: `apps/api/src/evals/metrics.ts`, `apps/api/src/evals/runner.ts`; data `apps/api/evals/baseline.json`
- Modify: `apps/api/src/cli/eval.ts` (subcommand `run`)
- Test: `apps/api/src/evals/metrics.spec.ts`, `apps/api/src/evals/runner.spec.ts`

**Interfaces:**
- Produces:
  - `precisionAtK(ranked: string[], relevant: Set<string>, k = 15): number`: relevant ids among the first `k`, divided by how many ids those first `k` hold; `0` for an empty list.
  - `recallAtK(ranked: string[], relevant: Set<string>, k = 15): number | null`: relevant ids among the first `k`, divided by `relevant.size`; `null` when nothing is relevant.
  - `unjudgedAtK(ranked: string[], judged: Set<string>, k = 15): number`
  - `type EvalConfig = { name: string; run(profile: EvalProfile, now: Date): Promise<string[]> }` (returns ranked process ids)
  - `type ConfigScore = { name: string; precision: number; recall: number; unjudged: number }` (macro-averages over profiles; recall skips profiles where it is `null`; `unjudged` is the total count)
  - `runEval(configs: EvalConfig[], profiles: EvalProfile[], qrels: Qrels, now: Date): Promise<ConfigScore[]>`
  - CLI `pnpm eval run [--record] [--update-baseline=<config>] [--markdown]`. It loads the snapshot, uses `now = frozenAt`, and runs the configs `keywords`, `embeddings`, `hybrid`. Without `--record` it is offline: both caches get `inner = null`. With `--record`, a miss calls Ollama or the LLM and is saved. It prints a table and exits 1 if the config named in `baseline.json` scores more than **0.02** below its recorded precision or recall. `--update-baseline=<config>` rewrites `baseline.json` `{ config, precision, recall, frozenAt }` from that config's scores.
- Recall here is pooled recall: the share of the relevant processes that some method surfaced and the judge confirmed. Say so wherever the number is published.

- [ ] **Step 1: Write the failing tests**
  - `metrics.spec.ts`: `precisionAtK(['a','b','c'], {a,c}) === 2/3`; `precision of [] is 0`; `precision looks only at the first k` (20 ids, relevant only at position 16 → 0); `recallAtK(['a','b'], {a,z}) === 0.5`; `recall is null when nothing is relevant`; `unjudgedAtK counts ids without a label`
  - `runner.spec.ts` (fake configs): `macro-averages precision over profiles`; `skips null recall in the average`; `runs every query at the snapshot time` (the fake config records the `now` it receives); `sums unjudged across profiles`
- [ ] **Step 2: Run** `pnpm --filter api test metrics runner`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: First numbers.** `pnpm eval run --record --update-baseline=hybrid`, then `pnpm eval run` with Ollama stopped and `ANTHROPIC_API_KEY` unset. Expected: the same table both times, `unjudged` 0 for all three configs, exit 0. Record the table in `docs/data-notes.md`.
- [ ] **Step 6: Commit** `feat(api): offline eval for retrieval with a regression gate`

---

### Task 8: LLM re-rank with reasons, and degraded mode

**Files:**
- Create: `apps/api/src/matching/rerank.ts`
- Modify: `apps/api/src/matching/matching.service.ts`, `matching.module.ts` (import `LlmModule`), `apps/api/src/evals/runner.ts` and `cli/eval.ts` (config `hybrid+rerank`)
- Test: `apps/api/src/matching/rerank.spec.ts`, `apps/api/src/matching/matching.service.spec.ts`

**Interfaces:**
- Consumes: `Llm`, `LLM`, `config.rerankModel` (Task 5); `retrieve`, `CompanyProfile`, `ProcessRecord` (Tasks 2–3).
- Produces:
  - `rerank(llm: Llm, model: string, profile: CompanyProfile, candidates: ProcessRecord[]): Promise<{ id: string; reason: string }[]>`: best first, only processes that fit. One call. Each candidate is sent as id, entity, reference, description (first 600 characters), contracting method and price. The model is asked for a `reason` of one Spanish sentence, at most 140 characters, saying why the process fits **this** company. Ids that were not candidates and repeated ids are dropped; reasons are trimmed and cut to 140 characters.
  - `type Match = { process: ProcessRecord; reason: string | null }`, `type MatchResult = { matches: Match[]; degraded: boolean }`
  - `MatchingService`'s constructor gains a third parameter, `llm: Llm | null` (injected with `LLM`); the model is `config.rerankModel`.
  - `MatchingService.match(profile: CompanyProfile, options?: { now?: Date; limit?: number }): Promise<MatchResult>`. `limit` defaults to 15. With an LLM: retrieve 50, re-rank, return the first `limit` with reasons, `degraded: false`. With no LLM (`llm` is `null`) or when the call throws: the first `limit` retrieved, `reason: null`, `degraded: true`, and the error logged.
  - **Exception:** `LlmCacheMissError` is rethrown, never turned into a degraded result. Otherwise an offline eval with a missing recording would quietly score the fallback and report it as the re-ranker.

- [ ] **Step 1: Write the failing tests**
  - `rerank.spec.ts` (fake `Llm`): `returns the model's order with its reasons`; `drops ids that were not candidates`; `drops repeated ids, keeping the first`; `cuts reasons to 140 characters`; `sends each candidate's description cut to 600 characters`; `includes the category descriptions and the free text in the prompt`
  - `matching.service.spec.ts`: `match returns re-ranked processes with reasons`; `falls back to retrieval order when the LLM throws` (`degraded: true`, reasons `null`, error logged); `is degraded when no LLM is configured`; `an LLM that keeps nothing yields no matches and is not degraded`; `rethrows a cache miss instead of degrading`
- [ ] **Step 2: Run** `pnpm --filter api test rerank matching.service`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: Measure.** `pnpm eval run --record`, then `pnpm eval judge` if `unjudged` is above 0, then `pnpm eval run`. Expected: `hybrid+rerank` precision above `hybrid`; record the table. If it is not above, that is a finding: record it and tell the owner before going on.
- [ ] **Step 6: Commit** `feat(api): LLM re-rank with reasons and a degraded fallback`

---

### Task 9: Search-term expansion, and choosing what ships

Spec 4.3 step 1 adds LLM-expanded terms from the free text, and says the eval decides the final mix. This task measures it and fixes the shipped configuration. If time is short, cut this task first: ship `hybrid+rerank`.

**Files:**
- Create: `apps/api/src/matching/expand.ts`
- Modify: `matching.service.ts`, `evals/runner.ts`, `cli/eval.ts`, `apps/api/evals/baseline.json`
- Test: `apps/api/src/matching/expand.spec.ts`, `matching.service.spec.ts`

**Interfaces:**
- Produces:
  - `expandTerms(llm: Llm, model: string, profile: CompanyProfile): Promise<string[]>`: up to 12 Spanish search phrases a contracting entity would write for what this company sells; lowercase, trimmed, no duplicates, none longer than 60 characters. `[]` when the description is empty (no call).
  - `match` gains the option `expand?: boolean` (default set in Step 5). When true and an LLM is available, the expanded terms are passed to `retrieve` as `extraTerms`; a failed expansion logs and continues without them, except `LlmCacheMissError`, which is rethrown.
  - Eval config `hybrid+expand+rerank`.

- [ ] **Step 1: Write the failing tests**
  - `expand.spec.ts`: `returns cleaned, distinct phrases`; `keeps at most 12`; `makes no call for an empty description`
  - `matching.service.spec.ts`: `passes expanded terms to retrieval when expand is on`; `continues without expansion when it fails`; `rethrows a cache miss from expansion`
- [ ] **Step 2: Run** `pnpm --filter api test expand matching.service`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: Decide.** `pnpm eval run --record`, `pnpm eval judge` for new unjudged pairs, `pnpm eval run`. Ship the configuration with the best precision whose recall is within 0.02 of the best recall; on a tie, the one with fewer LLM calls. Set `match`'s `expand` default accordingly, run `pnpm eval run --update-baseline=<shipped config>`, and record the full table and the choice in `docs/data-notes.md`.
- [ ] **Step 6: Commit** `feat(api): measured search-term expansion; fix the shipped matching config`

---

### Task 10: CI and published numbers

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `README.md`

**Interfaces:**
- Consumes: `pnpm test`, `pnpm lint`, `pnpm eval run` (Task 7).

`ci.yml`: on `pull_request` and on `push` to `main`. One job on `ubuntu-latest` with a `pgvector/pgvector:pg18` service (the same Postgres major the recordings were made on: recordings are keyed on the exact candidate order, so CI and recording must share Spanish full-text behaviour) (user, password and database `postula`). Steps: checkout; pnpm and Node 22 with the pnpm cache; `pnpm install --frozen-lockfile`; create `postula_test` and enable `vector` in both databases (reuse `docker/init-db.sh` or the same SQL); `pnpm lint`; `pnpm --filter api exec tsc --noEmit -p tsconfig.json`; `pnpm test`; `pnpm eval run`, which must fail when `baseline.json` is missing (change the Task 7 behaviour of exiting 0 once the file is committed). Environment: `DATABASE_URL`, `TEST_DATABASE_URL`. No secrets, no Ollama, no `ANTHROPIC_API_KEY`.

README, new section "How good is the matching": the table from `pnpm eval run --markdown` for every configuration; the snapshot date and size; the number of sample companies; the owner agreement figure; how relevance was judged; and the limits, stated plainly: pooled recall, an LLM judge, a model family shared between judge and re-ranker, and that the spike's 68% / 58% used a different method and is not comparable. Also say that changing a category, a system prompt or a model invalidates the recordings: the owner must re-record (`pnpm eval run --record`, then `pnpm eval judge` for new pairs) before CI passes again, and forks cannot re-record.

- [ ] **Step 1: Write** `ci.yml`.
- [ ] **Step 2: Dry run locally.** Stop Ollama (`docker compose stop ollama`), then in a shell with `ANTHROPIC_API_KEY` unset run, in order, the workflow's commands from `pnpm install --frozen-lockfile` on. Expected: every command exits 0. Start Ollama again.
- [ ] **Step 3: Prove the gate.** Raise `precision` in `baseline.json` by 0.05 and run `pnpm eval run`. Expected: exit 1 with a message naming the config and the metric. Revert the file (`git checkout apps/api/evals/baseline.json`).
- [ ] **Step 4: Write the README section** from the real output.
- [ ] **Step 5: Commit** `ci: tests and offline evals on every PR; publish matching numbers`
- [ ] **Step 6: Owner checkpoint 4.** Tell the owner the workflow is unverified on GitHub until the repo exists, and ask whether to create it.
