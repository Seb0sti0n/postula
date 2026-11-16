# Postula Part 3: Web App, Streamed Matches and the Spend Cap — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pyme opens the web app, fills a one-minute profile, and sees its best open, biddable processes with a one-sentence reason each, streamed to the screen, while LLM spend stays under the owner's monthly cap.

**Architecture:** The NestJS API gains `POST /api/matches`, which streams newline-delimited JSON events: the retrieved candidates first, then each re-ranked match with its reason as the LLM produces it, then a `done` event that says whether results are degraded and why. Every LLM call goes through a budgeted wrapper that records its cost in Postgres and refuses calls once 90% of the monthly budget is spent; a per-IP daily quota and a per-(profile, day) result cache limit spend further. A new Next.js app in `apps/web` proxies `/api/*` to the API and renders the profile form and the streamed list. There are no accounts yet: the profile lives in the browser.

**Tech Stack:** NestJS 12 (ESM), AI SDK 7 (`streamText` + `Output.array`, `elementStream`), Drizzle 0.45 + Postgres, zod 4, Next.js (App Router, latest stable at install time), React, Tailwind CSS v4, Vitest 4 + Testing Library + jsdom, supertest.

**Spec:** `docs/superpowers/specs/2026-11-12-postula-design.md` (sections 2 goal 1, 4.2 first visit, 4.3 step 3, 5.2, 6 UI rules, 7 step 5).

**Builds on:** Part 2 (`docs/superpowers/plans/2026-11-15-postula-part2-matching-evals.md`): `MatchingService.match`, `rerank`, `expandTerms`, `Llm`, `FileCachedLlm`, `LlmCacheMissError`, the eval configs. Part 2's eval must keep passing unchanged in meaning.

**Out of scope (Part 4 and later):** the process page and per-process chat, accounts and magic links, the "improve your results" optional profile and its nudge, deploy, the README demo GIF.

## Global Constraints

- UI text in Spanish with correct accents; code, comments and docs in English.
- Mobile-friendly, list-first home screen; the first-time profile takes about one minute (spec 6, 2).
- Searches work anonymously (spec 5.2).
- LLM budget: `LLM_MONTHLY_BUDGET_USD` default **10**; switch to degraded mode at **90%** of it (USD 9). The month is the calendar month in America/Bogota.
- Prices, USD per million tokens: `claude-haiku-5-5` **0.10 input / 0.50 output**; `claude-opus-5-5` **4 / 20**. A configured model with no price is a startup error.
- Per-IP limit: `LLM_MATCHES_PER_IP_PER_DAY` default **20** searches that use the LLM; a cache hit does not count.
- Results: **15** matches per search, re-ranked from **50** candidates (Part 2 values).
- Degraded mode keeps matching working: retrieval order, no reasons, a Spanish notice saying results are less precise right now (spec 5.2). It covers no API key, budget reached, IP quota reached and LLM failure.
- Never send browser-like headers to SECOP; nothing in this part calls SECOP.
- Secrets only through `.env`. Commit messages carry no `Co-Authored-By` or other Claude attribution.
- Open-source dependencies only; no UI component kit beyond Tailwind.

## Review Focus

1. **An NDJSON line split across network chunks, including inside a multibyte character** (`ñ`, `é`): the client must reassemble it and never drop or garble an event (Task 6 tests).
2. **The visitor closes the tab mid-stream:** the API stops consuming the LLM stream and stops writing, and the cost of the call is still recorded (Task 5 and Task 3 tests).
3. **The LLM fails after some matches were already streamed:** the shown matches stay, the list is filled up to 15 from retrieval order without reasons, and the degraded notice appears (Task 4 and Task 6 tests).
4. **A profile saved in the browser that no longer validates** (a category id that was removed, an older shape, corrupted JSON, storage disabled): the app shows the form, pre-filled with what is still valid, and never crashes (Task 7 tests).
5. **Two searches at the moment the budget crosses the 90% line:** both may run; the overshoot is at most one call per in-flight request, and the provider's console spend limit is the backstop (Task 3, documented shortcut).

---

### Task 1: Departments list and profile validation

The Part 2 profile accepts any department string; the API now takes profiles from the internet.

**Files:**

- Create: `apps/api/src/matching/departments.ts`
- Modify: `apps/api/src/matching/profile.ts`
- Test: `apps/api/src/matching/profile.spec.ts`

**Interfaces:**

- Produces: `DEPARTMENTS: readonly string[]` (the 33 values below, in this order) and `type Department`. `companyProfileSchema.departments` becomes an array of `DEPARTMENTS` values, unique, at most 33; empty means the whole country.

The values are exactly SECOP's `departamento_entidad` spellings (checked against the processes dataset on 2026-11-15): `Distrito Capital de Bogotá`, `Amazonas`, `Antioquia`, `Arauca`, `Atlántico`, `Bolívar`, `Boyacá`, `Caldas`, `Caquetá`, `Casanare`, `Cauca`, `Cesar`, `Chocó`, `Córdoba`, `Cundinamarca`, `Guainía`, `Guaviare`, `Huila`, `La Guajira`, `Magdalena`, `Meta`, `Nariño`, `Norte de Santander`, `Putumayo`, `Quindío`, `Risaralda`, `San Andrés, Providencia y Santa Catalina`, `Santander`, `Sucre`, `Tolima`, `Valle del Cauca`, `Vaupés`, `Vichada`.

- [ ] **Step 1: Write the failing tests** in `profile.spec.ts`: `accepts known departments`; `rejects an unknown department` (`'Bogota'` without the accent and prefix fails); `rejects repeated departments`; `accepts no departments as the whole country`; `DEPARTMENTS has 33 distinct values`.
- [ ] **Step 2: Run** `pnpm --filter api test profile`. Expected: FAIL.
- [ ] **Step 3: Implement.** The eval profiles (`apps/api/evals/profiles.json`) have no departments, so they stay valid.
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(api): validate profile departments against SECOP's list`

---

### Task 2: Streamed re-rank

The re-rank returns its matches as a stream of elements, so reasons reach the screen one by one. The eval keeps using the collected result.

**Files:**

- Modify: `apps/api/src/llm/llm.ts`, `apps/api/src/llm/file-cached-llm.ts`, `apps/api/src/matching/rerank.ts`
- Test: `apps/api/src/llm/file-cached-llm.spec.ts`, `apps/api/src/matching/rerank.spec.ts`

**Interfaces:**

- Produces:
  - `type LlmArrayRequest<T> = { model: string; system: string; prompt: string; element: z.ZodType<T>; schemaName: string }`
  - `type LlmStream<T> = { elements: AsyncIterable<T>; usage: Promise<LlmResult<unknown>['usage']> }`
  - `Llm.streamArray<T>(request: LlmArrayRequest<T>): LlmStream<T>` (new method on the interface).
  - `AiSdkLlm.streamArray`: `streamText` with `output: Output.array({ element, name: schemaName })`, yielding `result.elementStream`; `usage` from the result's usage, missing counts as 0. Confirm the field names in `apps/api/node_modules/ai/dist/index.d.ts` (`elementStream` is documented there as available only with `Output.array()`). No sampling parameters: Claude Opus 5.5 and Haiku 5.5 reject non-default `temperature`.
  - `FileCachedLlm.streamArray`: same key rule as `generateObject` (`llmCacheKey` over model, system, prompt, schemaName). A hit yields the recorded elements, each re-validated with `element` (a failing element makes the record a miss, as now). A miss with an inner Llm passes elements through as they arrive and writes the record only when the stream completes; a stream that errors or is abandoned writes nothing. A miss with `inner === null` throws `LlmCacheMissError` on the first `next()`.
  - `rerankStream(llm, model, profile, candidates, limit): LlmStream<{ id: string; reason: string }>`: the same prompt as `rerank` plus one line naming `limit` as the maximum number of matches, and the element schema `{ id, reason }` with `schemaName` `'RerankedMatch'`. Elements are filtered as they arrive: ids that were not candidates and repeated ids are dropped, reasons are trimmed and cut to 140 characters, and the stream ends after `limit` kept elements.
  - `rerank(llm, model, profile, candidates, limit = 15)` collects `rerankStream`; its result is unchanged in meaning. No recordings exist yet, so the prompt and schema changes cost nothing.

- [ ] **Step 1: Write the failing tests**
  - `file-cached-llm.spec.ts`: `streamArray replays recorded elements without calling inner`; `streamArray records only a completed stream` (a fake inner that throws after two elements leaves no file); `streamArray offline miss throws LlmCacheMissError`; `a recorded element that fails the schema is a miss`.
  - `rerank.spec.ts`: `rerankStream yields kept matches as they arrive` (a fake whose elements resolve one at a time: the first kept match is observed before the fake releases the second); `rerankStream drops non-candidates and repeats while streaming`; `rerankStream stops after limit`; `the prompt names the limit`; the existing `rerank` tests stay green against a fake that implements `streamArray`.
- [ ] **Step 2: Run** `pnpm --filter api test file-cached-llm rerank`. Expected: FAIL.
- [ ] **Step 3: Implement.** Fakes in existing specs that implement only `generateObject` gain `streamArray`.
- [ ] **Step 4: Run** `pnpm --filter api test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(api): stream re-ranked matches element by element`

---

### Task 3: LLM spend ledger and monthly cap

**Files:**

- Create: `apps/api/src/llm/budgeted-llm.ts`, `apps/api/src/llm/prices.ts`, migration `apps/api/drizzle/0002_*.sql` (via `pnpm --filter api db:generate`)
- Modify: `apps/api/src/db/schema.ts`, `apps/api/src/llm/llm.module.ts`, `apps/api/src/config.ts`, `.env.example`
- Test: `apps/api/src/llm/budgeted-llm.spec.ts`, `apps/api/src/llm/prices.spec.ts`, `apps/api/src/config.spec.ts`

**Interfaces:**

- Produces:
  - Table `llm_calls`: `id` serial, `at` timestamptz default now, `model` text, `purpose` text (the request's `schemaName`), `input_tokens` int, `output_tokens` int, `cost_usd` numeric(12,6). Index on `at`.
  - `PRICES_USD_PER_MTOK: Record<string, { input: number; output: number }>` with the two models in Global Constraints; `costUsd(model, usage): number`, throwing for an unknown model.
  - `config.llmMonthlyBudgetUsd` (`LLM_MONTHLY_BUDGET_USD`, default 10) and `config.llmMatchesPerIpPerDay` (`LLM_MATCHES_PER_IP_PER_DAY`, default 20); both positive numbers, else a startup error.
  - `LlmBudgetExhaustedError` (exported).
  - `BudgetedLlm(inner: Llm, db: Db, budgetUsd: number, now: () => Date = () => new Date()) implements Llm`: before each call, sums `cost_usd` for the current Bogota calendar month and throws `LlmBudgetExhaustedError` when the sum is at least `0.9 * budgetUsd`; after each call (for a stream, when `usage` resolves, also when the consumer stopped early) inserts one `llm_calls` row. A failed call with no usage records nothing.
  - `LlmModule` provides `LLM` as `new BudgetedLlm(new AiSdkLlm(key), db, config.llmMonthlyBudgetUsd)` when a key is set, `null` otherwise. It also checks at startup that `config.rerankModel` has a price. The eval CLI keeps building its own unbudgeted Llm; eval spend is the owner's, approved per run.

- [ ] **Step 1: Write the failing tests**
  - `prices.spec.ts`: `costUsd of 1M input and 1M output tokens on haiku is 0.60`; `an unknown model throws`.
  - `budgeted-llm.spec.ts` (test DB, fake inner): `records each call with its cost`; `refuses at 90% of the budget` (seed rows worth 9.00 of a 10 budget → `LlmBudgetExhaustedError`, inner not called); `allows just below 90%` (8.99); `counts only the current Bogota month` (a row at 2026-10-31T23:30 Bogota time does not count on 2026-11-01); `records a stream's usage even when the consumer stops early`.
  - `config.spec.ts`: `defaults budget 10 and 20 searches per IP`; `rejects a non-positive budget`.
- [ ] **Step 2: Run** `pnpm --filter api test prices budgeted-llm config`. Expected: FAIL.
- [ ] **Step 3: Implement.** Concurrency: add `// shortcut: two in-flight requests can both pass the check near the line; the overshoot is one call each and the provider console limit is the backstop. Upgrade to a row lock if traffic grows.` Add both keys to `.env.example` with a one-line comment each, and a comment telling the owner to also set a spend limit in the Anthropic console.
- [ ] **Step 4: Run** `pnpm db:migrate` against the dev database, then `pnpm --filter api test`. Expected: migration applies; all PASS.
- [ ] **Step 5: Commit** `feat(api): record LLM spend and stop at the monthly cap`

---

### Task 4: Streamed matching with quota, cache and degraded causes

**Files:**

- Create: `apps/api/src/matching/match-events.ts`, `apps/api/src/matching/llm-quota.ts`, `apps/api/src/matching/match-cache.ts`, migration `apps/api/drizzle/0003_*.sql`
- Modify: `apps/api/src/matching/matching.service.ts`, `apps/api/src/matching/matching.module.ts`, `apps/api/src/db/schema.ts`
- Test: `apps/api/src/matching/matching.service.spec.ts`, `apps/api/src/matching/llm-quota.spec.ts`, `apps/api/src/matching/match-cache.spec.ts`

**Interfaces:**

- Produces:
  - `type ProcessView = { id: string; entity: string; reference: string | null; description: string; department: string | null; city: string | null; modality: string | null; basePriceCop: number | null; offerDeadline: string; secopUrl: string | null }`: `description` cut to 300 characters, `offerDeadline` as an ISO string. `toView(record: ProcessRecord): ProcessView`.
  - `type DegradedCause = 'no-llm' | 'budget' | 'rate-limit' | 'error'`
  - `type MatchEvent = { type: 'candidates'; processes: ProcessView[] } | { type: 'match'; id: string; reason: string } | { type: 'done'; degraded: false } | { type: 'done'; degraded: true; cause: DegradedCause }`
  - `MatchingService.matchStream(profile, options?: { now?: Date; limit?: number; expand?: boolean; clientKey?: string; signal?: AbortSignal }): AsyncIterable<MatchEvent>`. Order: expansion (when on), retrieval of 50, one `candidates` event with all 50 in retrieval order, then `match` events, then exactly one `done`. A cache hit emits the cached matches whose ids are among today's candidates. Otherwise: `llm` null → `no-llm`; `clientKey` given and the quota refuses → `rate-limit`; `LlmBudgetExhaustedError` → `budget`; any other error (including after some matches) → `error`, logged with its stack. `LlmCacheMissError` is rethrown, as in Part 2. A completed, non-degraded result is stored in the cache. When `signal` aborts, the generator stops pulling from the LLM stream and returns without a `done` event.
  - `MatchingService.match` keeps its Part 2 signature and `MatchResult` (with `cause?: DegradedCause` added when degraded), implemented by collecting `matchStream`, so the eval and the HTTP path share one code path.
  - `LlmQuota` (injectable, in memory): `tryTake(clientKey: string, now: Date): boolean`, allowing `config.llmMatchesPerIpPerDay` per Bogota calendar day per key. Add `// shortcut: in-memory, resets on restart and is per process; move to Postgres if the API runs more than one instance.`
  - Table `match_cache`: `key` text primary key, `created_at` timestamptz default now, `matches` jsonb (`{ id, reason }[]`). `MatchCache.get(key)`, `MatchCache.put(key, matches)` (also deletes rows older than 2 days). `matchCacheKey(profile, day, limit, expand): string` = sha256 hex of `JSON.stringify([profile, day, limit, expand])` with the profile as parsed by `companyProfileSchema` (stable key order), where `day` is the Bogota date `YYYY-MM-DD`.

- [ ] **Step 1: Write the failing tests**
  - `matching.service.spec.ts`: `matchStream emits candidates, then matches, then done`; `the first match is emitted before the LLM finishes` (a fake stream that releases elements one at a time); `no LLM gives done degraded no-llm`; `quota refused gives rate-limit and makes no LLM call`; `budget exhausted gives budget`; `an LLM error after two matches keeps them and ends degraded error`; `a cache miss is rethrown`; `a second identical search the same day is served from the cache without an LLM call and without taking quota`; `a cached match whose process closed is not emitted`; `abort stops pulling from the LLM`; `match collects matchStream` (the existing `match` tests stay green).
  - `llm-quota.spec.ts`: `allows the configured number per day`; `resets on the next Bogota day`; `keys are independent`.
  - `match-cache.spec.ts` (test DB): `round-trips matches`; `the key changes with the day, limit and expand flag`; `put deletes rows older than two days`.
- [ ] **Step 2: Run** `pnpm --filter api test matching.service llm-quota match-cache`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm db:migrate`, `pnpm --filter api test`, then `pnpm eval run` once a snapshot and recordings exist (skip and say so if they do not yet). Expected: all PASS; eval numbers identical to before this task.
- [ ] **Step 5: Commit** `feat(api): stream matches with a per-IP quota and a daily result cache`

---

### Task 5: HTTP API

**Files:**

- Create: `apps/api/src/matching/matching.controller.ts`, `apps/api/src/categories/categories.controller.ts`
- Modify: `apps/api/src/main.ts`, `apps/api/src/matching/matching.module.ts`, `apps/api/src/app.module.ts`, `apps/api/src/config.ts`, `.env.example`
- Test: `apps/api/test/matches.e2e-spec.ts` (supertest, run by `pnpm --filter api test:e2e`; make sure `vitest.config.e2e.ts` exists and uses the test DB)

**Interfaces:**

- Produces:
  - Global prefix `api`. `config.trustProxy` (`TRUST_PROXY`, default false) sets Express `trust proxy`, so `req.ip` is the visitor's IP behind Coolify.
  - `GET /api/categories` → `{ id, name, description }[]` in `CATEGORIES` order. `GET /api/departments` → `DEPARTMENTS`.
  - `POST /api/matches`, body a `CompanyProfile`. Invalid body → 400 `{ message: 'Perfil inválido', issues: [{ path, message }] }` from zod. Valid → 200, `Content-Type: application/x-ndjson; charset=utf-8`, `Cache-Control: no-store`, one `MatchEvent` per line, each written and flushed as it is produced, `clientKey = req.ip`. When the request closes early, the controller aborts `matchStream` through an `AbortController`. An error before the first event → 500 JSON; an error after the first event → the stream ends (the client treats a stream without `done` as an error).
- Consumes: `MatchingService.matchStream`, `companyProfileSchema`, `DEPARTMENTS`, `CATEGORIES`.

- [ ] **Step 1: Write the failing e2e tests** (Nest testing module with `LLM` overridden by a fake that streams two matches, and the test DB seeded with three open processes): `GET /api/categories returns 48 categories`; `GET /api/departments returns 33`; `POST /api/matches streams candidates, two matches and done as NDJSON`; `an invalid profile is a 400 with issues`; `closing the request aborts the LLM stream` (the fake records that its iterator's `return()` was called); `requests from different IPs have separate quotas` (with `TRUST_PROXY` on and `X-Forwarded-For` set; quota set to 1).
- [ ] **Step 2: Run** `pnpm --filter api test:e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e`, then start the API and run `curl -N -X POST localhost:3000/api/matches -H 'Content-Type: application/json' -d '{"categoryIds":["desarrollo-software"],"description":"","departments":[],"minCop":null,"maxCop":null}'`. Expected: tests PASS; curl prints lines as they are produced (with no data synced yet, `candidates` is empty and `done` follows).
- [ ] **Step 5: Commit** `feat(api): HTTP endpoints for categories, departments and streamed matches`

---

### Task 6: Web app scaffold and the match stream client

**Files:**

- Create: `apps/web/` (Next.js App Router, TypeScript, Tailwind v4, ESLint off in favour of the repo's oxlint), `apps/web/src/lib/api-types.ts`, `apps/web/src/lib/match-stream.ts`, `apps/web/src/lib/match-state.ts`, `apps/web/vitest.config.ts`
- Modify: root `package.json` (scripts `dev`, `test`, `lint` cover both apps), `pnpm-workspace.yaml` if needed, `.env.example` (`API_URL`), `README.md` (how to run the web app)
- Test: `apps/web/src/lib/match-stream.test.ts`, `apps/web/src/lib/match-state.test.ts`

**Interfaces:**

- Produces:
  - `api-types.ts`: copies of `CompanyProfile`, `ProcessView`, `DegradedCause`, `MatchEvent` from the API, with a one-line comment naming the API file each mirrors (no shared package yet: spec 5 says only if needed).
  - `next.config.ts` rewrites `/api/:path*` to `${API_URL ?? 'http://localhost:3000'}/api/:path*`. The web dev server runs on port 3001. Root `pnpm dev` starts both apps.
  - `readMatchStream(body: ReadableStream<Uint8Array>): AsyncIterable<MatchEvent>`: decodes with `TextDecoder` in streaming mode, splits on `\n`, ignores blank lines, throws on a line that is not valid JSON or has an unknown `type`.
  - `type MatchState = { status: 'searching' | 'ranking' | 'done' | 'error'; candidates: ProcessView[]; shown: { process: ProcessView; reason: string | null }[]; degraded: DegradedCause | null }` and `reduceMatch(state: MatchState, event: MatchEvent): MatchState`. On `candidates` → `ranking`. On `match` → appends the candidate with that id and its reason. On a degraded `done` → `shown` is the matches so far followed by candidates not yet shown, in retrieval order with `reason: null`, up to 15. On a non-degraded `done` → `shown` unchanged. `initialMatchState`. `failMatch(state): MatchState` for a network error or a stream that ended without `done`: keeps `shown`, fills it like a degraded `done` when candidates exist, and sets `status: 'error'` when there are none.

- [ ] **Step 1: Write the failing tests**
  - `match-stream.test.ts`: `parses events split across chunks`; `parses a multibyte character split across chunks` (the bytes of `ñ` in two chunks); `ignores blank lines`; `throws on invalid JSON`; `throws on an unknown event type`.
  - `match-state.test.ts`: `candidates move to ranking`; `matches append in arrival order with their reasons`; `a match for an unknown id is ignored`; `degraded done fills from retrieval order without reasons up to 15`; `degraded done after two matches keeps them first`; `failMatch with no candidates is an error`.
- [ ] **Step 2: Run** `pnpm --filter web test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Scaffold with `create-next-app` (TypeScript, App Router, Tailwind, `src/` directory, no ESLint), then pin the installed versions in `package.json`. Root layout: `<html lang="es">`, title "Postula", a short Spanish description.
- [ ] **Step 4: Run** `pnpm --filter web test && pnpm --filter web build && pnpm lint`. Expected: PASS, build succeeds.
- [ ] **Step 5: Commit** `feat(web): Next.js app with a streamed match client`

---

### Task 7: Profile form

**Files:**

- Create: `apps/web/src/components/profile-form.tsx`, `apps/web/src/components/category-picker.tsx`, `apps/web/src/lib/profile-storage.ts`, `apps/web/src/lib/budget-ranges.ts`
- Test: `apps/web/src/components/profile-form.test.tsx`, `apps/web/src/lib/profile-storage.test.ts`

**Interfaces:**

- Consumes: `GET /api/categories`, `GET /api/departments` (fetched once by the page and passed in as props).
- Produces:
  - `<ProfileForm categories departments initial? onSubmit(profile: CompanyProfile) />`.
  - Fields, with this copy:
    - "¿Qué vendes?": search box (placeholder "Busca tu actividad, p. ej. aseo, software, obras"), matching name and description, ignoring accents and case; pick up to 3 shown as removable chips; at 3 the others are disabled with the hint "Máximo 3 actividades".
    - "Cuéntanos con tus palabras qué ofreces (opcional)": textarea, max 1000 characters, with a counter.
    - "¿Dónde puedes trabajar?": "Todo el país" (default) or a list of department checkboxes.
    - "¿Qué tamaño de contrato puedes manejar?": a single select over `BUDGET_RANGES`: Cualquiera (null/null); Hasta $50 millones (null/50,000,000); $50 a $500 millones (50,000,000/500,000,000); $500 millones a $5.000 millones (500,000,000/5,000,000,000); Más de $5.000 millones (5,000,000,000/null).
    - Submit "Ver procesos", disabled until one activity is picked.
  - `loadProfile(categoryIds: Set<string>, departments: Set<string>): Partial<CompanyProfile> | null` and `saveProfile(profile)`, under the localStorage key `postula.profile.v1`. Every storage access is wrapped in try/catch. Loading drops unknown categories and departments, and returns null for corrupted JSON or a different shape.
  - Every input has a visible label; chips can be removed with the keyboard.

- [ ] **Step 1: Write the failing tests**
  - `profile-form.test.tsx`: `submit is disabled until an activity is picked`; `search ignores accents` ("energia" finds "Material eléctrico e iluminación" by its description); `a fourth activity cannot be picked`; `submits the chosen budget range as minCop and maxCop`; `Todo el país submits no departments`; `pre-fills from initial`.
  - `profile-storage.test.ts`: `round-trips a profile`; `drops a removed category`; `returns null for corrupted JSON`; `returns null when localStorage throws`.
- [ ] **Step 2: Run** `pnpm --filter web test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter web test && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): one-minute company profile`

---

### Task 8: Streamed results page

**Files:**

- Create: `apps/web/src/app/page.tsx` (replace the scaffold), `apps/web/src/components/match-list.tsx`, `apps/web/src/components/process-card.tsx`, `apps/web/src/lib/format.ts`
- Test: `apps/web/src/components/match-list.test.tsx`, `apps/web/src/lib/format.test.ts`

**Interfaces:**

- Consumes: `ProfileForm`, `loadProfile`/`saveProfile`, `readMatchStream`, `reduceMatch`, `failMatch`.
- Produces:
  - The page: with no valid stored profile it shows the form; on submit it saves the profile, `POST`s to `/api/matches` and renders `<MatchList state />`, with an "Editar perfil" button that returns to the pre-filled form. With a stored profile it searches immediately. A new search aborts the previous one.
  - `<MatchList state onRetry />`. The status line, in an `aria-live="polite"` region: "Buscando procesos abiertos…" (searching), "Ordenando con IA…" (ranking).
  - Degraded notices, by cause:
    - `no-llm` and `error`: "Mostramos los resultados sin ordenar con IA, así que pueden ser menos precisos por ahora."
    - `budget`: "Alcanzamos el límite de uso de IA de este mes; los resultados no están ordenados con IA y pueden ser menos precisos."
    - `rate-limit`: "Hiciste muchas búsquedas hoy; esta no se ordenó con IA y puede ser menos precisa."
  - Empty result: "No encontramos procesos abiertos para este perfil. Prueba con más departamentos o un rango de contrato más amplio."
  - Error with nothing shown: "No pudimos buscar en este momento." plus an "Intentar de nuevo" button.
  - `<ProcessCard view reason />`: the reference (or the start of the description) as the title; the entity; "Municipio, Departamento"; the modality; the price via `formatCop`; "Cierra el {formatDeadline}" with "({formatRelative})"; the reason in italics when present; a "Ver en SECOP" link with `target="_blank" rel="noopener noreferrer"`.
  - `formatCop(n: number | null): string`: `Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 })`; null → "Sin presupuesto publicado".
  - `formatDeadline(iso: string): string`: day, short month, year and time in `America/Bogota`, locale `es-CO`.
  - `formatRelative(iso: string, now: Date): string`: "hoy", "mañana", "en N días".

- [ ] **Step 1: Write the failing tests**
  - `format.test.ts`: `formats COP without decimals`; `null price says Sin presupuesto publicado`; `formats the deadline in Bogota time` (`2026-11-20T22:00:00Z` → 20 nov 2026, 5:00 p. m.); `relative days: hoy, mañana, en 3 días`.
  - `match-list.test.tsx`: `shows the ranking status while matches stream`; `renders a reason under its process`; `shows the budget notice for a budget-degraded result`; `shows the empty message`; `shows retry on an error with nothing shown`; `the SECOP link opens in a new tab with noopener`.
- [ ] **Step 2: Run** `pnpm --filter web test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Layout: one column on phones, a centered column of at most 48rem on wider screens; cards with clear spacing; no horizontal scroll at 360 px wide.
- [ ] **Step 4: Run** `pnpm test && pnpm lint && pnpm --filter web build`. Then run both apps (`pnpm dev`), open http://localhost:3001 at a phone width, fill the profile and search with `ANTHROPIC_API_KEY` unset. Expected: tests PASS. On the page: the form takes under a minute; results (or the empty message while the dataset is down) appear with the `no-llm` notice; the page does not scroll horizontally at 360 px. With a key and synced data, reasons appear one by one.
- [ ] **Step 5: Commit** `feat(web): streamed match list with reasons and degraded notices`
