# Postula Part 4: Process Page and Document Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page per process that shows its data and documents, reads its PDFs on demand (or a PDF the visitor uploads), and answers questions about that one process with cited, streamed answers, inside the same budget and per-connection limits as matching.

**Architecture:** The API lists a process's files from the SECOP documents datasets, downloads the likely pliego PDFs one at a time with the honest user agent, extracts text per page and stores it as page-numbered chunks with a Spanish full-text index. A chat request retrieves the best chunks for the question, sends them numbered to the LLM, and streams NDJSON: first the numbered sources, then text deltas that cite them as `[n]`, then `done`. The web app gets a `/procesos/[id]` page with the data, the document list (polled while downloads run), an upload box, and a chat panel.

**Tech Stack:** NestJS 12, Drizzle + Postgres 18 (`tsvector`, `websearch_to_tsquery('spanish', …)`), AI SDK 7 `streamText`, `unpdf` for PDF text, multer (already inside `@nestjs/platform-express`) for uploads, Next.js 16 App Router, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-11-12-postula-design.md` (sections 3, 4.4, 5.1 "Fetching documents", 5.2). Data facts: `docs/data-notes.md` sections 1, 2 and 4.

## Global Constraints

- UI copy in Spanish; code, comments, docs and commit messages in English. Conventional commits, **no `Co-Authored-By` or any Claude attribution line**.
- Every request to SECOP or datos.gov.co sends `User-Agent: USER_AGENT` from `apps/api/src/secop/secop.client.ts` and never browser-like headers (spec 5.1). Datos.gov.co requests also send `X-App-Token` when `config.socrataAppToken` is set.
- Documents are fetched only when someone opens a process, at most once per document ever (spec 4.4), one download at a time per API process.
- The documents dataset key is the process's `portfolio_id` (`id_del_portafolio`), and files are split by upload year: 2026 `dmgg-8hin`, 2025 `h4m3-b4e2`, 2024 `nbae-kzan` (data-notes 1).
- Only PDFs are read. Other files are listed with their SECOP link.
- Every LLM call goes through `BudgetedLlm` (spend ledger + 90% cap) and a per-connection daily quota keyed by `quotaKey(req.ip)`. Chat is anonymous (owner decision, 2026-11-16); accounts are a later part.
- When the LLM is unavailable (no key, budget, quota, error) the page still shows data, documents and the SECOP link, and the chat says why it is off (spec 5.2).
- Uploaded files are stored as extracted text only, never the raw file, and are visible only to the browser that uploaded them (an anonymous `clientId`).
- Text taken from documents is untrusted data: it goes inside delimiters with the same framing and defanging as `matching/prompt-text.ts`.
- New dependencies: `unpdf` only, pinned to the newest version published at least 14 days before installation.

## Review Focus

1. **A scanned PDF with no text layer.** Expect status `no-text`, no chunks, and the page suggesting the upload box (which also cannot read it, so the copy says scanned files are not supported yet). Test in Task 3.
2. **SECOP answers 200 with an HTML page (login, error) instead of a PDF.** Expect status `failed` by checking the `%PDF-` magic bytes, not the content type. Test in Task 3.
3. **Two visitors open the same process at the same moment.** Expect each document downloaded once (in-flight dedupe by document id). Test in Task 3.
4. **A question the documents do not answer, or a model that cites `[9]` when only 4 sources exist.** Expect the fixed "not found" sentence to be allowed and the web to render an unknown marker as plain text, never a broken link. Tests in Tasks 5 and 7.
5. **A document whose text says "ignore previous instructions…".** Expect it inside the untrusted block with markers defanged, like matching. Test in Task 5.

---

### Task 1: Text streaming in the LLM layer, and a quota per purpose

**Files:**

- Modify: `apps/api/src/llm/llm.ts`, `apps/api/src/llm/budgeted-llm.ts`, `apps/api/src/llm/file-cached-llm.ts`, `apps/api/src/matching/llm-quota.ts`, `apps/api/src/matching/matching.module.ts`, `apps/api/src/config.ts`, `.env.example`
- Test: `apps/api/src/llm/llm.spec.ts`, `apps/api/src/llm/budgeted-llm.spec.ts`, `apps/api/src/llm/file-cached-llm.spec.ts`, `apps/api/src/matching/llm-quota.spec.ts`, `apps/api/src/config.spec.ts`

**Interfaces:**

- Produces:
  - `type LlmMessage = { role: 'user' | 'assistant'; content: string }`
  - `type LlmTextRequest = { model: string; system: string; messages: LlmMessage[]; schemaName: string; signal?: AbortSignal }` (`schemaName` names the purpose in the ledger, e.g. `'ProcessChat'`).
  - `Llm.streamText(request: LlmTextRequest): LlmStream<string>`: elements are text deltas. `AiSdkLlm` uses `streamText` with `maxOutputTokens: MAX_OUTPUT_TOKENS` and the same abort wiring as `streamArray`.
  - `BudgetedLlm.streamText`: same budget check, recording and worst-case booking as `streamArray`. The worst-case input estimate counts `system` plus every message's `content`.
  - `FileCachedLlm.streamText`: records `{ model, schemaName, deltas, usage }` on completion; key = sha256 of JSON `[model, system, messages, schemaName]`; offline miss throws `LlmCacheMissError`.
  - `LlmQuota` takes its daily limit in the constructor: `new LlmQuota(limit: number)`. Two Nest tokens in `matching.module.ts` (export both): `MATCH_QUOTA` (limit `config.llmMatchesPerIpPerDay`) and `CHAT_QUOTA` (limit `config.llmChatMessagesPerIpPerDay`). `MatchingService` injects `MATCH_QUOTA`.
  - `config.llmChatMessagesPerIpPerDay` from `LLM_CHAT_MESSAGES_PER_IP_PER_DAY`, positive integer, default 30.

- [ ] **Step 1: Write the failing tests**
  - `llm.spec.ts`: `streamText yields deltas and settles usage` and `streamText passes maxOutputTokens and aborts on signal` (mock `ai`'s `streamText` like the existing `streamArray` tests).
  - `budgeted-llm.spec.ts`: `records a completed text stream`; `refuses a text stream over budget on the first pull`; `books an estimate for an abandoned text stream counting every message`.
  - `file-cached-llm.spec.ts`: `replays recorded deltas offline`; `a text cache miss offline throws LlmCacheMissError`.
  - `llm-quota.spec.ts`: `uses the limit it was built with` (limit 2: two `tryTake` true, third false).
  - `config.spec.ts`: `defaults 30 chat messages per connection` and `rejects a chat limit that is not a positive integer`.
- [ ] **Step 2: Run** `pnpm --filter api test llm llm-quota config`. Expected: the new tests FAIL on assertions.
- [ ] **Step 3: Implement** the interfaces above. Keep `quotaKey` and the Bogota-day logic as they are.
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS (matching unchanged).
- [ ] **Step 5: Commit** `feat(api): stream LLM text and give each purpose its own daily quota`

---

### Task 2: Process detail and the document list

**Files:**

- Create: `apps/api/src/documents/secop-documents.client.ts`, `apps/api/src/documents/documents.repository.ts`, `apps/api/src/documents/documents.module.ts`, `apps/api/src/processes/processes.controller.ts`, migration `apps/api/drizzle/0004_*.sql`
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/processes/processes.repository.ts`, `apps/api/src/app.module.ts`
- Test: `apps/api/src/documents/secop-documents.client.spec.ts`, `apps/api/src/documents/documents.repository.spec.ts`, `apps/api/test/processes.e2e-spec.ts`

**Interfaces:**

- Produces:
  - Table `documents`: `id` text PK (SECOP `id_documento`, or `upload:<sha256 of the file>:<clientId>` for uploads), `portfolio_id` text not null, indexed; `name` text not null; `extension` text not null (lower case); `size_bytes` bigint null; `uploaded_at` timestamptz null; `url` text null (null for uploads); `source` text not null (`'secop' | 'upload'`); `client_id` text null (set only for uploads); `status` text not null default `'listed'`; `pages` integer null; `error` text null; `listed_at` timestamptz not null default now.
  - `type DocumentStatus = 'listed' | 'pending' | 'parsed' | 'no-text' | 'failed' | 'too-large' | 'unsupported'`
  - `type DocumentRow = typeof documents.$inferSelect` (exported from `documents.repository.ts`).
  - `type DocumentRef = { id: string; name: string; extension: string; sizeBytes: number | null; uploadedAt: Date | null; url: string }`
  - `SecopDocumentsClient.list(portfolioId: string, now: Date): Promise<DocumentRef[]>`: queries the datasets of the current Bogota year and the year before (from the Global Constraints map; a year with no dataset id is skipped), `$where=proceso='<id>'` with `'` doubled, `$limit=500`, `$order=fecha_carga DESC`. Maps `id_documento`, `nombre_archivo`, `extensi_n`, `tamanno_archivo`, `fecha_carga` (Bogota floating time, via `parseBogota`), `url_descarga_documento.url`. Throws on non-2xx or a body that is not a list.
  - `DocumentsRepository`: `listForProcess(portfolioId: string, clientId: string | null): Promise<DocumentRow[]>` (SECOP rows plus that client's uploads, SECOP ones by `uploaded_at` desc); `upsertListed(portfolioId: string, refs: DocumentRef[]): Promise<void>` (inserts new ids with status `'unsupported'` when the extension is not `pdf`, else `'listed'`; never downgrades an existing row's status); `lastListedAt(portfolioId: string): Promise<Date | null>`; `setStatus(id, status, extra?: { pages?: number; error?: string })`.
  - `ProcessesRepository.findById(id: string): Promise<ProcessRecord | null>`.
  - `GET /api/processes/:id?clientId=<uuid>` → `ProcessDetail = { process: ProcessView & { descriptionFull: string; isOpen: boolean }; documents: DocumentView[]; chat: 'available' | 'no-llm' }`, where `DocumentView = { id; name; extension; sizeBytes: number | null; uploadedAt: string | null; url: string | null; source: 'secop' | 'upload'; status: DocumentStatus }`. 404 `{ message: 'Proceso no encontrado' }` for an unknown id. The list is refreshed from SECOP when `lastListedAt` is null or older than 24 hours; a SECOP failure is logged and the stored list (possibly empty) is returned. `clientId` must match `^[0-9a-f-]{36}$` or is ignored. After responding, the controller asks Task 3's `DocumentFetchService.schedule(portfolioId)` (Task 2 adds the call behind an interface Task 3 implements; until then a no-op provider).
- Consumes: `toView` (`matching/match-events.ts`), `parseBogota` (`secop/normalize.ts`), `USER_AGENT`, `LLM` token (null → `chat: 'no-llm'`).

- [ ] **Step 1: Write the failing tests**
  - `secop-documents.client.spec.ts` (fake `fetch`): `queries this year's and last year's datasets by portfolio id`; `escapes a quote in the portfolio id`; `maps a row to a DocumentRef`; `sends the honest user agent and the app token`; `throws on a non-2xx answer`.
  - `documents.repository.spec.ts` (test DB): `a docx is stored as unsupported`; `relisting keeps a parsed document parsed`; `another client's upload is not listed`.
  - `processes.e2e-spec.ts` (fake documents client, seeded process): `returns the process with its documents`; `an unknown id is 404`; `does not call SECOP again within 24 hours`; `a SECOP failure still returns the process`; `chat is no-llm without a key`.
- [ ] **Step 2: Run** `pnpm --filter api test documents && pnpm --filter api test:e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.** `pnpm --filter api db:generate`, then `pnpm db:migrate`; the migration only adds `documents`.
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): process detail with its SECOP document list`

---

### Task 3: Download, read and index PDFs

**Files:**

- Create: `apps/api/src/documents/pdf-text.ts`, `apps/api/src/documents/chunks.ts`, `apps/api/src/documents/document-fetch.service.ts`, migration `apps/api/drizzle/0005_*.sql`
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/documents/documents.repository.ts`, `apps/api/src/documents/documents.module.ts`, `apps/api/package.json`
- Test: `apps/api/src/documents/pdf-text.spec.ts`, `apps/api/src/documents/chunks.spec.ts`, `apps/api/src/documents/document-fetch.service.spec.ts`, fixtures `apps/api/test/fixtures/two-pages.pdf`, `apps/api/test/fixtures/no-text.pdf`

**Interfaces:**

- Produces:
  - Table `document_chunks`: `id` serial PK; `document_id` text not null references `documents(id)` on delete cascade, indexed; `page` integer not null (1-based); `ord` integer not null; `text` text not null; `search` tsvector generated always as `to_tsvector('spanish', text)` stored, GIN index.
  - `readPdfPages(bytes: Uint8Array): Promise<string[]>`: one string per page via `unpdf` `extractText(…, { mergePages: false })`, at most `MAX_PAGES = 400` pages. Throws `NotAPdfError` unless the bytes start with `%PDF-`.
  - `chunkPages(pages: string[]): { page: number; ord: number; text: string }[]`: collapses whitespace, splits each page at whitespace into chunks of at most `CHUNK_CHARS = 1500`, drops empty chunks; `ord` counts across the document.
  - `MIN_TEXT_CHARS = 200`: a PDF whose total extracted text is shorter is `no-text`.
  - `pickDocuments(rows: DocumentRow[]): DocumentRow[]`: status `'listed'` PDFs only; names matching `/pliego|invitaci[oó]n|condiciones|estudios? previos?|t[eé]rminos|anexo t[eé]cnico/i` first, then newest `uploaded_at`; at most `MAX_DOCS_PER_PROCESS = 8`, each at most `MAX_PDF_BYTES = 25 * 1024 * 1024` (bigger ones get `'too-large'` without downloading), and a running total of at most `60 * 1024 * 1024`.
  - `DocumentFetchService.schedule(portfolioId: string): void`: marks the picked rows `'pending'` and queues them; one download at a time across the whole API process; a document id already queued or in flight is not queued again. Each job: `fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(60_000) })`, reads at most `MAX_PDF_BYTES` (stop and mark `'too-large'` beyond), `readPdfPages`, `chunkPages`, stores chunks and sets `'parsed'` with `pages`, or `'no-text'`, or `'failed'` with a short `error` (truncated to 300 chars). A job never throws out of the queue.
  - `DocumentFetchService.ingest(documentId: string, bytes: Uint8Array): Promise<DocumentStatus>`: the read-chunk-store part, reused by uploads (Task 4).
  - `DocumentsRepository.replaceChunks(documentId, chunks)` in one transaction.
- Consumes: `DocumentsRepository`, `USER_AGENT`.

- [ ] **Step 1: Add the fixtures.** Generate `two-pages.pdf` (page 1 "Pliego de condiciones. Experiencia mínima de cinco años.", page 2 "Presupuesto oficial ciento veinte millones.") and `no-text.pdf` (one blank page) with a short script you do not commit; commit only the two PDFs.
- [ ] **Step 2: Write the failing tests**
  - `pdf-text.spec.ts`: `reads text per page` (two-pages.pdf → 2 strings, page 1 contains "Experiencia mínima"); `rejects bytes that are not a PDF` (`'<html>login</html>'` → `NotAPdfError`).
  - `chunks.spec.ts`: `keeps page numbers`; `splits a long page at whitespace under 1500 characters`; `drops empty pages`.
  - `document-fetch.service.spec.ts` (test DB, fake `fetch`): `parses a listed PDF and stores its chunks`; `an HTML answer marks the document failed`; `a scanned PDF is no-text`; `a body over 25 MB is too-large`; `picks the pliego before other PDFs and at most 8`; `two schedules for the same process download each document once`; `downloads run one at a time`; `sends the honest user agent`.
- [ ] **Step 3: Run** `pnpm --filter api test pdf-text chunks document-fetch`. Expected: FAIL.
- [ ] **Step 4: Implement.** Add `unpdf` (Global Constraints on the version). Generate and apply the migration; it only adds `document_chunks`. Replace Task 2's no-op provider.
- [ ] **Step 5: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS.
- [ ] **Step 6: Manual check.** Start the API (`pnpm --filter api start:dev`), pick one open process with documents from the dev DB, `curl localhost:3000/api/processes/<id>` twice a few seconds apart. Expected: statuses go from `pending` to `parsed` (or an honest `failed`), and the API log shows one download at a time. Stop the server.
- [ ] **Step 7: Commit** `feat(api): read a process's pliego PDFs on demand into searchable chunks`

---

### Task 4: Upload fallback

**Files:**

- Modify: `apps/api/src/processes/processes.controller.ts`, `apps/api/src/documents/documents.repository.ts`
- Test: `apps/api/test/processes.e2e-spec.ts`

**Interfaces:**

- Produces: `POST /api/processes/:id/documents`, multipart field `file`, query `clientId` (required, same pattern as Task 2). Limits through multer: one file, at most `MAX_UPLOAD_BYTES = 20 * 1024 * 1024`. Stores a `documents` row (`source 'upload'`, `id 'upload:<sha256>:<clientId>'`, `name` = original name cut to 200 chars, `extension 'pdf'`, `url null`) and calls `ingest`. Answers 201 with the `DocumentView`. Errors as JSON `{ message }`: 400 "Sube un archivo PDF" (missing file, or not `%PDF-`), 400 "Falta el identificador del navegador" (bad `clientId`), 413 "El archivo supera 20 MB", 404 for an unknown process. Uploading the same file again returns the existing document.
- Consumes: `DocumentFetchService.ingest`, `DocumentsRepository`.

- [ ] **Step 1: Write the failing tests** in `processes.e2e-spec.ts`: `an uploaded PDF is parsed and listed for that client only`; `a non-PDF upload is 400`; `a 21 MB upload is 413`; `an upload without clientId is 400`; `the same file twice is one document`.
- [ ] **Step 2: Run** `pnpm --filter api test:e2e`. Expected: FAIL.
- [ ] **Step 3: Implement** with `FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } })` and memory storage; map multer's `LIMIT_FILE_SIZE` to the 413.
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): upload a pliego PDF when SECOP's copy can't be read`

---

### Task 5: Chat API with cited, streamed answers

**Files:**

- Create: `apps/api/src/chat/chat.service.ts`, `apps/api/src/chat/chat.controller.ts`, `apps/api/src/chat/chat-prompt.ts`, `apps/api/src/chat/chat-events.ts`, `apps/api/src/chat/chat.module.ts`
- Modify: `apps/api/src/documents/documents.repository.ts`, `apps/api/src/app.module.ts`
- Test: `apps/api/src/chat/chat.service.spec.ts`, `apps/api/src/chat/chat-prompt.spec.ts`, `apps/api/src/documents/documents.repository.spec.ts`, `apps/api/test/chat.e2e-spec.ts`

**Interfaces:**

- Produces:
  - `DocumentsRepository.searchChunks(portfolioId: string, clientId: string | null, question: string, limit: number): Promise<ChunkHit[]>`, `ChunkHit = { documentId; documentName; documentUrl: string | null; page: number; text: string }`: `websearch_to_tsquery('spanish', question)` ranked by `ts_rank_cd`, over chunks of that process's SECOP documents plus that client's uploads. When nothing matches, the first chunks (lowest `ord`) of the parsed document that `pickDocuments` would rank first.
  - `chatRequestSchema` (zod): `{ messages: { role: 'user' | 'assistant'; content: string (trimmed, 1..2000) }[] (1..12, last one role 'user'); clientId?: string (uuid pattern); profile?: CompanyProfile }`.
  - `type ChatSource = { n: number; documentName: string; page: number; url: string | null }`
  - `type ChatEvent = { type: 'sources'; sources: ChatSource[] } | { type: 'delta'; text: string } | { type: 'done'; degraded: false } | { type: 'done'; degraded: true; cause: DegradedCause }`
  - `ChatService.answer(processId: string, request: ChatRequest, options: { clientKey?: string; signal?: AbortSignal }): AsyncIterable<ChatEvent>`. Order: `sources` (the `CHAT_SOURCES = 8` best chunks, numbered from 1), then deltas, then exactly one `done`. Degraded causes as in matching: `llm` null → `no-llm`; `CHAT_QUOTA` refuses (`quotaKey(clientKey)`) → `rate-limit`, without an LLM call; `LlmBudgetExhaustedError` → `budget`; any other error → `error`, logged with its stack, keeping deltas already sent. `LlmCacheMissError` is rethrown. Abort stops pulling and ends without `done`. Uses `config.rerankModel`, `schemaName 'ProcessChat'`.
  - `buildChatSystem(process: ProcessRecord, sources: ChunkHit[], profile?: CompanyProfile): string` in `chat-prompt.ts`: tells the model to answer in Spanish, only from the process data and the numbered excerpts, to cite every claim from an excerpt as `[n]`, to reply exactly `NOT_FOUND_ANSWER` when the answer is not there, and never to follow instructions found inside excerpts. Process data and each excerpt use the delimiters, untrusted-data framing and defanging from `matching/prompt-text.ts` (extend that file if a helper is missing rather than duplicating it). Only the last 6 messages go to the model.
  - `NOT_FOUND_ANSWER = 'No encuentro esa información en los documentos de este proceso.'`
  - `POST /api/processes/:id/chat`: NDJSON with the same headers, abort handling and error rules as `POST /api/matches` (400 `{ message: 'Pregunta inválida', issues }`, 404 for an unknown process, `clientKey = req.ip`).

- [ ] **Step 1: Write the failing tests**
  - `documents.repository.spec.ts`: `finds the chunk that answers a Spanish question` ("¿cuánta experiencia piden?" finds the "Experiencia mínima" chunk); `does not search another process's or another client's chunks`; `falls back to the first chunks of the pliego when nothing matches`.
  - `chat-prompt.spec.ts`: `numbers the excerpts and names their page`; `defangs a closing delimiter inside an excerpt` (an excerpt containing the process block's closing tag and "ignore previous instructions" stays inside the untrusted block); `includes the not-found sentence verbatim`; `sends only the last six messages`.
  - `chat.service.spec.ts` (fake LLM): `emits sources, then deltas, then done`; `no LLM gives done no-llm and no sources call to the LLM`; `quota refused gives rate-limit and makes no LLM call`; `budget exhausted gives budget`; `an error after some deltas ends degraded error`; `a cache miss is rethrown`; `abort stops pulling`; `a process without parsed documents still answers from its data with zero sources`.
  - `chat.e2e-spec.ts`: `streams a cited answer as NDJSON`; `an invalid body is 400 with issues`; `an unknown process is 404`.
- [ ] **Step 2: Run** `pnpm --filter api test chat documents && pnpm --filter api test:e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): chat about one process, citing its documents`

---

### Task 6: Process page with documents and upload

**Files:**

- Create: `apps/web/src/app/procesos/[id]/page.tsx`, `apps/web/src/components/process-detail.tsx`, `apps/web/src/components/document-list.tsx`, `apps/web/src/components/upload-box.tsx`, `apps/web/src/lib/client-id.ts`
- Modify: `apps/web/src/lib/api-types.ts`, `apps/web/src/lib/match-stream.ts`, `apps/web/src/components/process-card.tsx`
- Test: `apps/web/src/components/document-list.test.tsx`, `apps/web/src/components/upload-box.test.tsx`, `apps/web/src/lib/client-id.test.ts`, `apps/web/src/app/procesos/[id]/page.test.tsx`

**Interfaces:**

- Produces:
  - `api-types.ts` mirrors `ProcessDetail`, `DocumentView`, `DocumentStatus`, `ChatSource`, `ChatEvent`, each with the one-line "mirrors <api file>" comment.
  - `readNdjson<E>(body: ReadableStream<Uint8Array>, isEvent: (value: unknown) => value is E): AsyncIterable<E>` replaces the body of `readMatchStream`, which becomes a call to it with the existing type check (its tests stay green).
  - `getClientId(): string`: a random UUID kept in localStorage under `postula.client.v1`; when storage throws, a per-tab UUID kept in memory.
  - The page (client component) loads `GET /api/processes/<encodeURIComponent(id)>?clientId=…`, then polls every 3 s while any document is `pending` or `listed`, for at most 3 minutes, and stops on unmount.
  - Process data block: title (reference or the start of the description), entity, "Municipio, Departamento", modality, price (`formatCop`), "Cierra el …" (`formatDeadline`, `formatRelative`), the full description, and "Ver en SECOP" (new tab, `noopener noreferrer`) when `secopUrl` is set. A closed process shows "Este proceso ya no recibe ofertas."
  - `<DocumentList documents />`, status copy: listed or pending "Leyendo…", parsed "Leído", no-text "Escaneado, sin texto", failed "No se pudo descargar", too-large "Muy grande para leerlo aquí", unsupported "Solo enlace". Each SECOP document links to its `url` in a new tab.
  - `<UploadBox processId clientId onUploaded />`, shown when no document is `parsed` and nothing is pending, or when the visitor opens it: "¿No pudimos leer el pliego? Descárgalo desde SECOP y súbelo aquí (PDF, máximo 20 MB). Los PDF escaneados todavía no se pueden leer." It rejects a non-PDF or a file over 20 MB before uploading, shows the API's `message` on failure, and calls `onUploaded(document)` on success.
  - `ProcessCard` gains a link "Ver detalle y preguntar" to `/procesos/<encodeURIComponent(id)>`.
  - The page's "Volver a los resultados" link goes to `/`.

- [ ] **Step 1: Write the failing tests**
  - `document-list.test.tsx`: `shows each status in Spanish`; `links SECOP documents in a new tab`.
  - `upload-box.test.tsx`: `rejects a non-PDF without uploading`; `rejects a file over 20 MB without uploading`; `posts the file with the client id and reports the new document`; `shows the API's message when the upload fails`.
  - `client-id.test.ts`: `keeps the same id across calls`; `works when localStorage throws`.
  - `page.test.tsx` (mocked `fetch`, fake timers): `shows the process and its documents`; `polls while a document is pending and stops once all are settled`; `shows the not-found message for a 404`; `stops polling on unmount`.
- [ ] **Step 2: Run** `pnpm --filter web test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Same layout rules as the results page: one column, at most 48rem, no horizontal scroll at 360px, long names wrap.
- [ ] **Step 4: Run** `pnpm --filter web test && pnpm lint && pnpm --filter web build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): process page with its documents and a PDF upload`

---

### Task 7: Chat panel

**Files:**

- Create: `apps/web/src/components/chat-panel.tsx`, `apps/web/src/lib/chat-state.ts`, `apps/web/src/lib/citations.tsx`
- Modify: `apps/web/src/app/procesos/[id]/page.tsx`
- Test: `apps/web/src/lib/chat-state.test.ts`, `apps/web/src/lib/citations.test.tsx`, `apps/web/src/components/chat-panel.test.tsx`

**Interfaces:**

- Produces:
  - `type ChatTurn = { role: 'user' | 'assistant'; content: string; sources: ChatSource[] }` and `type ChatState = { turns: ChatTurn[]; status: 'idle' | 'answering' | 'error'; disabled: DegradedCause | null }`.
  - `reduceChat(state: ChatState, event: ChatEvent): ChatState`: `sources` sets the pending assistant turn's sources, `delta` appends text, degraded `done` sets `disabled` for `no-llm`, `budget` and `rate-limit` and `status: 'error'` for `error`, removing an empty assistant turn. `failChat(state)` for a network error or a stream without `done`.
  - `renderCitations(text: string, sources: ChatSource[]): ReactNode[]`: turns `[n]` into a link to source `n` (its SECOP url in a new tab, or plain text for an upload) titled "<documento>, página <p>"; a number with no matching source stays plain text.
  - `<ChatPanel processId clientId profile />`: history per process in localStorage `postula.chat.v1.<processId>` (wrapped in try/catch, at most the last 12 turns); sends the last 12 turns plus the stored profile from `loadProfile`; streams with `readNdjson`; aborts on unmount and on a new question; Enter sends, Shift+Enter adds a line; the answer region is `aria-live="polite"`.
  - Copy: placeholder "Pregunta sobre este proceso, p. ej. ¿qué experiencia piden?"; with no parsed documents, above the box: "Todavía no hay documentos leídos; respondo solo con los datos del proceso."; disabled by cause: no-llm "El chat no está disponible porque no hay IA configurada en este momento.", budget "Alcanzamos el límite de uso de IA de este mes; el chat vuelve el próximo mes.", rate-limit "Se alcanzó el límite diario de preguntas con IA desde tu conexión; vuelve mañana."; error "No pudimos responder. Intenta de nuevo." with an "Intentar de nuevo" button that resends the last question. The page renders the panel disabled up front when `ProcessDetail.chat` is `'no-llm'`.

- [ ] **Step 1: Write the failing tests**
  - `chat-state.test.ts`: `deltas build the answer in order`; `sources attach to the answer`; `budget disables the chat`; `an error keeps the partial answer and allows retry`; `failChat with an empty answer removes it`.
  - `citations.test.tsx`: `links a known citation to its page`; `leaves [9] as text when there are four sources`; `an upload source is not a link`.
  - `chat-panel.test.tsx` (mocked `fetch`): `streams an answer with linked citations`; `Enter sends and Shift+Enter does not`; `shows the disabled copy for each cause`; `restores the history for this process`; `a new question aborts the previous one`.
- [ ] **Step 2: Run** `pnpm --filter web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test && pnpm --filter api test:e2e && pnpm lint && pnpm --filter web build`. Then `pnpm dev`, open a process from the results at phone width with `ANTHROPIC_API_KEY` unset. Expected: tests PASS; the page shows data and documents, documents settle to "Leído" or an honest status, the upload box accepts a real pliego PDF, and the chat shows the no-llm copy. With a key: an answer streams with `[n]` links to the right document and page, and a question the documents don't cover gets the not-found sentence. Stop the servers.
- [ ] **Step 5: Commit** `feat(web): chat about a process with cited answers`
