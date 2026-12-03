# Entity Contract History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The process page shows the contracting entity's competitive contract history: how many contracts, how many went to pymes, the typical value and the top 5 winners.

**Architecture:** The daily sync stores each process's `codigo_entidad`. A new `history` module asks datos.gov.co's contracts dataset for two server-side summaries per entity, caches the result in Postgres for 24 hours (1 h backoff after a failure) and serves it from `GET /api/processes/:id/history`. The web page loads that endpoint separately, after the process, and renders a section between the process data and the documents.

**Tech Stack:** NestJS 12 ESM (relative imports end in `.js`), Drizzle 0.45 on Postgres 18, Vitest 4, Next.js 16 client components, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-02-entity-history-design.md`

## Global Constraints

- UI copy in Spanish; code, comments, docs and commit messages in English. Conventional commits, **no `Co-Authored-By` or any Claude attribution line**.
- Every request to datos.gov.co sends `User-Agent: USER_AGENT` (`apps/api/src/secop/secop.client.ts`), `X-App-Token` when `config.socrataAppToken` is set, and `AbortSignal.timeout(REQUEST_TIMEOUT_MS)` (8 s, exported from `apps/api/src/documents/secop-documents.client.ts`). Never browser-like headers.
- Match contracts to processes on `codigo_entidad` only, never on the entity name.
- Competitive methods, exactly (allow-list): `Mínima cuantía`, `Selección Abreviada de Menor Cuantía`, `Selección abreviada subasta inversa`, `Concurso de méritos abierto`, `Licitación pública`, `Licitación pública Obra Publica`, `Contratación régimen especial (con ofertas)`, `Licitación Pública Acuerdo Marco de Precios`, `Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes`.
- Window: contracts signed since January 1 of the previous year, Bogota time.
- Cache 24 h; after a failure retry after 1 h; keep serving the last good summary, however old, when a refresh fails or the quota is spent.
- Per-connection quota: 50 lookups per Bogota day (`quotaKey(req.ip)`), taken only when a lookup actually calls datos.gov.co; cache hits are free; a shared in-flight lookup charges only the visitor who started it.
- Migrations additive only (`pnpm --filter api db:generate`). Tests use `postula_test` only. No new dependencies.
- Accessibility: status changes announced politely; works at phone width.

## Review Focus

1. An entity code containing a quote must not break the SoQL query (escaped like `secop-documents.client.ts` does) — Task 2 test `escapes a quote in the entity code`.
2. On January 1 before 05:00 UTC it is still December 31 in Bogota: the window must use the Bogota year — Task 2 test `the window starts on January 1 of the previous Bogota year`.
3. An entity with no competitive contracts: Socrata returns count `"0"` and no median; the summary must be `contracts: 0, medianCop: null`, not NaN — Task 2 test `an entity with no contracts has a null median`.
4. Two visitors opening a cold entity at once must cause one lookup and one quota charge — Task 3 test `concurrent lookups share one call`.
5. A slow datos.gov.co must never delay the process data: the history loads in its own request — Task 4 test `shows the process before the history arrives`.

---

### Task 1: Store the entity code on processes

**Files:**
- Modify: `apps/api/src/secop/secop.client.ts` (add `'codigo_entidad'` to `SELECT`), `apps/api/src/secop/normalize.ts` (`ProcessRow.entityCode`), `apps/api/src/db/schema.ts` (`processes.entityCode`), `apps/api/src/processes/processes.repository.ts` (`SYNCED_COLUMNS`)
- Create: migration `apps/api/drizzle/0007_*.sql` via `pnpm --filter api db:generate`
- Test: `apps/api/src/secop/normalize.spec.ts`, and the spec that already covers upserting an existing process (find it with `grep -rn "upsert" apps/api/src --include=*.spec.ts`)

**Interfaces:**
- Produces: `ProcessRow.entityCode: string | null`; column `processes.entity_code text` (nullable), Drizzle field `processes.entityCode`; `ProcessRecord` (row type) gains `entityCode`.

- [ ] **Step 1: Write the failing tests**
  - `normalize.spec.ts`: `maps the entity code` — a raw row with `codigo_entidad: '704258987'` gives `entityCode: '704258987'`; `a missing entity code is null` — without the field, `entityCode: null`.
  - Upsert spec: `a re-synced process gains its entity code` — upsert a row with `entityCode: null`, upsert the same id with `entityCode: '700103013'`, read it back: `'700103013'`.
- [ ] **Step 2: Run** `pnpm --filter api test -- normalize` and the upsert spec. Expected: FAIL.
- [ ] **Step 3: Implement.** Map `text(raw.codigo_entidad)`; add the column (nullable, no default) and `'entityCode'` to `SYNCED_COLUMNS`; generate the migration and check it is a single `ALTER TABLE "processes" ADD COLUMN "entity_code" text;`. Fix any test fixtures the new required `ProcessRow` field breaks.
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): store each process's entity code from SECOP`

### Task 2: Contracts summary client

**Files:**
- Create: `apps/api/src/history/secop-contracts.client.ts`
- Test: `apps/api/src/history/secop-contracts.client.spec.ts`

**Interfaces:**
- Produces:
  - `export const COMPETITIVE_METHODS: readonly string[]` (the 9 values in Global Constraints, in that order).
  - `export type EntityHistory = { since: string; contracts: number; pymeContracts: number; medianCop: number | null; topWinners: { name: string; isPyme: boolean; contracts: number; totalCop: number }[] }` — `since` is the window start as `'YYYY-01-01'`.
  - `export function historyWindowStart(now: Date): string` — `'YYYY-01-01'` for the previous Bogota year (use `bogotaNowFloating` from `apps/api/src/secop/normalize.ts`).
  - `export class SecopContractsClient { constructor(fetchFn: typeof fetch = fetch, appToken: string | null = config.socrataAppToken); summary(entityCode: string, now: Date): Promise<EntityHistory> }` — throws on a network error, a non-2xx response or a body that is not a list.

- [ ] **Step 1: Write the failing tests** (fake `fetch` in the style of `secop-documents.client.spec.ts`; `NOW = new Date('2026-12-02T15:00:00Z')`):
  - `asks the contracts dataset for totals and top winners` — exactly 2 requests to `/resource/jbjy-vk9h.json`. Both `$where` values contain `codigo_entidad='704258987'`, `fecha_de_firma >= '2025-01-01T00:00:00'` and `modalidad_de_contratacion in (` with all 9 methods quoted. Request 1 `$select` is `count(*) as n, sum(case(es_pyme="Si",1,true,0)) as pymes, median(valor_del_contrato) as median`. Request 2 also has `proveedor_adjudicado IS NOT NULL` in `$where`, `$select=proveedor_adjudicado, es_pyme, count(*) as n, sum(valor_del_contrato) as total`, `$group=proveedor_adjudicado, es_pyme`, `$order=n DESC, total DESC`, `$limit=5`.
  - `maps the summary` — responses `[{n:'111',pymes:'92',median:'27000000'}]` and `[{proveedor_adjudicado:'TRAESCAR SAS',es_pyme:'Si',n:'5',total:'344899465'},{proveedor_adjudicado:'X',es_pyme:'No',n:'3',total:'1.5'}]` give `{ since: '2025-01-01', contracts: 111, pymeContracts: 92, medianCop: 27000000, topWinners: [{ name: 'TRAESCAR SAS', isPyme: true, contracts: 5, totalCop: 344899465 }, { name: 'X', isPyme: false, contracts: 3, totalCop: 2 }] }` (amounts rounded to whole pesos).
  - `an entity with no contracts has a null median` — `[{n:'0',pymes:'0'}]` and `[]` give `contracts: 0, pymeContracts: 0, medianCop: null, topWinners: []`.
  - `the window starts on January 1 of the previous Bogota year` — `historyWindowStart(new Date('2027-01-01T03:00:00Z'))` is `'2025-01-01'`; `historyWindowStart(new Date('2027-01-01T06:00:00Z'))` is `'2026-01-01'`.
  - `escapes a quote in the entity code` — code `a'b` appears as `codigo_entidad='a''b'`.
  - `sends the honest user agent, the app token and the 8 s timeout` — `User-Agent` equals `USER_AGENT`, `X-App-Token` equals the token, `AbortSignal.timeout` called with `REQUEST_TIMEOUT_MS`.
  - `throws on a non-2xx answer` and `throws when the body is not a list`.
- [ ] **Step 2: Run** `pnpm --filter api test -- secop-contracts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** in `secop-contracts.client.ts`, with the same request helper shape as `SecopDocumentsClient.getRows`. Parse numbers with `Number` and round amounts with `Math.round`. A missing or non-finite median is `null`.
- [ ] **Step 4: Run** `pnpm --filter api test -- secop-contracts && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): summarize an entity's competitive contracts from SECOP`

### Task 3: Cached history, quota and endpoint

**Files:**
- Create: `apps/api/src/history/history.repository.ts`, `apps/api/src/history/history.service.ts`, `apps/api/src/history/history.module.ts`, migration `apps/api/drizzle/0008_*.sql` via `pnpm --filter api db:generate`
- Modify: `apps/api/src/db/schema.ts` (table), `apps/api/src/matching/llm-quota.ts` (`HISTORY_QUOTA`, `MAX_HISTORY_LOOKUPS_PER_DAY = 50`), `apps/api/src/matching/matching.module.ts` (provide and export `HISTORY_QUOTA` like `LISTING_QUOTA`), `apps/api/src/processes/processes.controller.ts` (endpoint), `apps/api/src/app.module.ts` (import `HistoryModule`)
- Test: `apps/api/test/history.e2e-spec.ts`

**Interfaces:**
- Consumes: `SecopContractsClient.summary`, `EntityHistory` (Task 2); `ProcessRecord.entityCode` (Task 1); `LlmQuota`, `quotaKey`.
- Produces:
  - Table `entity_histories`: `entity_code text primary key`, `summary jsonb` (nullable, an `EntityHistory`), `fetched_at timestamptz` (nullable), `failed_at timestamptz` (nullable).
  - `EntityHistoryService.lookup(entityCode: string, ipKey: string): Promise<EntityHistory | null>` — null means "could not check and nothing cached".
  - `GET /api/processes/:id/history` returns `HistoryResponse = { status: 'ok' | 'unavailable' | 'no-code'; history: EntityHistory | null }` (export the type from the controller file): `'no-code'` when the process has no entity code (the client is not called), `'ok'` with a summary, `'unavailable'` with `history: null`. Unknown process: 404 `{ message: 'Proceso no encontrado' }`.

- [ ] **Step 1: Write the failing e2e tests** in `history.e2e-spec.ts`. Boot `AppModule` the way `processes.e2e-spec.ts` does, overriding `DB` with `openTestDb()`, `SecopContractsClient` with a `vi.fn` summary mock and `HISTORY_QUOTA` with a fresh `LlmQuota`. Seed processes with and without `entityCode`; to age a cache row, update `fetched_at`/`failed_at` directly. Tests:
  - `returns the entity's summary` — `status: 'ok'` and the mocked history; `summary` called with `('704258987', expect.any(Date))`.
  - `serves the cached summary within 24 hours` — two requests, `summary` called once.
  - `refreshes after 24 hours` — `fetched_at` set 25 h ago, `summary` called again.
  - `a failure with nothing cached is unavailable and is not retried within an hour` — the mock rejects: `status: 'unavailable', history: null`; a second request does not call it; with `failed_at` 61 min ago it is called again.
  - `a failed refresh keeps serving the old summary` — a summary 25 h old, the mock rejects: `status: 'ok'` with the old summary, and the summary is still stored.
  - `the 51st new entity from one connection is not looked up but a cached one still is` — 50 entities looked up; the 51st gives `unavailable` without calling the mock; one of the first 50 still gives `ok`.
  - `concurrent lookups share one call` — two parallel requests for a cold entity: `summary` called once, and `vi.spyOn(quota, 'tryTake')` on the overriding `LlmQuota` called once.
  - `a process without an entity code is no-code` — the mock is not called.
  - `an unknown process is 404`.
- [ ] **Step 2: Run** `pnpm --filter api test:e2e -- history`. Expected: FAIL.
- [ ] **Step 3: Implement.** Repository: `get(code)`, `saveSummary(code, summary)` (sets `fetched_at` now and clears `failed_at`), `markFailed(code)` (sets `failed_at` only). Service: fresh (`fetched_at` < 24 h) → cached; in backoff (`failed_at` < 1 h) → cached summary or null; otherwise take quota (spent → cached or null), call the client, save or mark failed and return the last good summary or null. An in-flight `Map<string, Promise>` per entity code, cleared in `finally`, so concurrent callers share one lookup and one charge. Log failures with Nest's `Logger`.
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): serve a cached entity history per process`

### Task 4: History section on the process page

**Files:**
- Create: `apps/web/src/components/entity-history.tsx`
- Modify: `apps/web/src/lib/api-types.ts` (mirror `EntityHistory` and `HistoryResponse`), `apps/web/src/app/procesos/[id]/page.tsx` (mount the section between `<ProcessData>` and the documents section)
- Test: `apps/web/src/components/entity-history.test.tsx`, `apps/web/src/app/procesos/[id]/page.test.tsx`

**Interfaces:**
- Consumes: `GET /api/processes/:id/history` → `HistoryResponse` (Task 3); `formatCop` from `apps/web/src/lib/format.ts`.
- Produces: `<EntityHistory processId={string} entity={string} />`.

Copy, exactly:
- Heading: `Historial de {entity}`.
- Summary: `Desde enero de {year} firmó {n} contratos por convocatoria abierta; {p} fueron con pymes. Valor típico: {formatCop(medianCop)}.` With `n === 1`, use `1 contrato`. When `medianCop` is null, leave out the `Valor típico` sentence.
- Winners subheading: `Quién gana más seguido`. Each item: `{name}` plus ` (pyme)` when `isPyme`, then `{c} contratos · {formatCop(totalCop)}` (`1 contrato` when `c === 1`). Leave out the subheading and list when `topWinners` is empty.
- Loading: `Cargando historial…` inside an `aria-live="polite"` element. The whole section's status text is in that same live region.
- No contracts: `Esta entidad no tiene contratos por convocatoria abierta desde {year}.`
- Unavailable, or the request failed: `No pudimos consultar el historial de esta entidad por ahora.`
- `no-code`: render nothing.

- [ ] **Step 1: Write the failing tests** (mocked `fetch`, as in `upload-box.test.tsx`):
  - `entity-history.test.tsx`:
    - `shows the summary and the top winners` — checks the exact summary sentence for `{ since: '2025-01-01', contracts: 111, pymeContracts: 92, medianCop: 27000000 }`, `TRAESCAR SAS (pyme)` and `5 contratos`.
    - `says when the entity has no contracts` — `Esta entidad no tiene contratos por convocatoria abierta desde 2025.`
    - `says when the history could not be checked` — for `unavailable` and for a rejected fetch.
    - `renders nothing without an entity code`.
    - `announces loading politely`.
    - `uses the singular for one contract`.
    - `aborts the request on unmount`.
  - `page.test.tsx`: `shows the process before the history arrives` — the history fetch never resolves, and the process heading and documents still render. Route `/history` in the existing fetch stub.
- [ ] **Step 2: Run** `pnpm --filter web test`. Expected: FAIL.
- [ ] **Step 3: Implement** the component with one fetch in a `useEffect` keyed on `processId`, aborted on cleanup, styled like the document list section. Mount it in the page with `load.detail.process.entity`.
- [ ] **Step 4: Run** `pnpm test && pnpm --filter api test:e2e && pnpm lint && pnpm --filter web build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): show the entity's contract history on the process page`
