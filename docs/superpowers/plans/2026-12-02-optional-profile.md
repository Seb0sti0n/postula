# Optional Company Profile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pymes can add optional qualifications (RUP, experience, financial indicators, team, certifications) that the chat uses to judge whether they meet a process's requirements, with nudges while they are empty.

**Architecture:** A separate `Qualifications` object, kept apart from `CompanyProfile` so the match cache key and the eval are untouched. The web stores it in `localStorage` and sends it only with chat requests. The chat prompt gains a qualifications block and an instruction to name missing data.

**Tech Stack:** NestJS 12 ESM (relative imports end in `.js`), zod 4, Vitest 4, Next.js 16 client components, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-02-optional-profile-design.md` (local only; not committed by the owner's choice)

## Global Constraints

- UI copy in Spanish; code, comments and commit messages in English. Conventional commits, **no `Co-Authored-By` or any Claude attribution line**.
- Follow the ponytail rules: the smallest complete change, reuse existing helpers and patterns, no speculative options or abstractions. Comment only the why.
- `profileText` and `companyProfileSchema` stay byte-for-byte unchanged (they key the re-rank cache, the match cache and the eval judge).
- No new dependencies. Tests first. Accessible labels on every field; works at phone width.
- Exact copy:
  - Section summary: `Mejora tus resultados (opcional)`
  - Privacy line: `Estos datos se guardan solo en este navegador y se envían con tus preguntas al chat.`
  - List nudge: `Completa tu perfil (RUP, experiencia, indicadores) para que el chat pueda decirte si cumples los requisitos.`
  - Chat nudge: `Sin tu RUP, experiencia e indicadores no puedo decirte si cumples los requisitos.`

## Review Focus

1. Old saved profiles have no qualifications key: they must still load, with no nudge errors — Task 2 test `a browser with no saved qualifications gets empty ones`.
2. A corrupted or hand-edited saved value (e.g. `rupCodes: ["abc"]`, `yearsExperience: -3`) must be dropped, not crash or be sent to the API (which would reject the whole chat request) — Task 2 test `drops invalid saved values`.
3. Filling qualifications must not change the match request body — Task 2 test `the search request does not carry qualifications`.
4. Prompt injection through free text (`pastContracts`, `certifications`) — Task 1 test `defangs the free text`, reusing `defang` from `apps/api/src/matching/prompt-text.ts`.
5. An empty qualifications object must add nothing to the prompt — Task 1 test `empty qualifications add no block`.

---

### Task 1: Qualifications in the chat API

**Files:**
- Create: `apps/api/src/chat/qualifications.ts`
- Modify: `apps/api/src/chat/chat-events.ts` (request schema), `apps/api/src/chat/chat-prompt.ts` (`buildChatSystem`), `apps/api/src/chat/chat.service.ts` (pass it through)
- Test: `apps/api/src/chat/qualifications.spec.ts`, `apps/api/src/chat/chat-prompt.spec.ts`

**Interfaces:**
- Produces:
  - `qualificationsSchema` (zod object, every key required, values may be empty): `rupRegistered: boolean | null`; `rupCodes: string[]` (each `/^\d{8}$/`, unique, max 20); `yearsExperience: int 0–100 | null`; `pastContracts: string` (trimmed, max 1000); `assetsCop: int ≥ 0 | null`; `liquidityRatio: number ≥ 0 | null`; `debtRatio: number 0–1000 | null` (percent); `teamSize: int 0–100000 | null`; `certifications: string` (trimmed, max 500).
  - `type Qualifications = z.infer<typeof qualificationsSchema>`.
  - `qualificationsText(q: Qualifications): string | null` — English labels, one line per filled field, `null` when nothing is filled.
  - Chat request: `qualifications: qualificationsSchema.optional()`.
  - `buildChatSystem(process, sources, profile?, qualifications?)`.

- [ ] **Step 1: Write the failing tests**
  - `qualifications.spec.ts`:
    - `accepts a full set` and `accepts an empty set` (all null / `''` / `[]`).
    - `rejects a code that is not 8 digits`, `rejects repeated codes`, `rejects more than 20 codes`, `rejects negative experience`.
    - `lists only the filled fields` — e.g. `{ rupRegistered: true, rupCodes: ['43211500'], yearsExperience: 5, debtRatio: 45, rest empty }` gives text containing `RUP registered: yes`, `43211500`, `5 years`, `45%`, and not `Liquidity`.
    - `empty qualifications have no text` → `null`.
  - `chat-prompt.spec.ts`:
    - `adds the company qualifications` — the system prompt contains the `qualificationsText` output.
    - `empty qualifications add no block`.
    - `defangs the free text` — a `pastContracts` containing a fake heading or instruction is passed through `defang` like the profile is.
    - `asks to name missing company data` — the prompt always contains an instruction that, when a fit question needs company data that is not given, the answer says which data is missing and suggests adding it under "Mejora tus resultados".
    - The existing `profileText` assertions stay unchanged.
- [ ] **Step 2: Run** `pnpm --filter api test -- chat`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the schema and `qualificationsText` to `qualifications.ts`. Add the request field and pass `request.qualifications` into `buildChatSystem`. Add the block after the profile block, and add the instruction line.
- [ ] **Step 4: Run** `pnpm --filter api test && pnpm --filter api test:e2e && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): let the chat judge fit against the company's qualifications`

### Task 2: Qualifications form, storage and list nudge

**Files:**
- Create: `apps/web/src/lib/qualifications.ts` (type mirror, `EMPTY_QUALIFICATIONS`, `hasQualifications`, `saveQualifications`, `loadQualifications`), `apps/web/src/components/qualifications-fields.tsx`
- Modify: `apps/web/src/components/profile-form.tsx`, `apps/web/src/app/page.tsx`, `apps/web/src/components/match-list.tsx` (or the page, wherever the nudge fits the list best)
- Test: `apps/web/src/lib/qualifications.test.ts`, `apps/web/src/components/profile-form.test.tsx`, `apps/web/src/app/page.test.tsx`

**Interfaces:**
- Consumes: the `Qualifications` shape from Task 1 (mirror it with a "Mirrors …" comment, like `api-types.ts`).
- Produces:
  - `EMPTY_QUALIFICATIONS: Qualifications`; `hasQualifications(q: Qualifications): boolean`.
  - `saveQualifications(q)` and `loadQualifications(): Qualifications`. Use the key `postula.qualifications.v1`, with the same try/catch style as `profile-storage.ts`. Load returns `EMPTY_QUALIFICATIONS` when nothing is saved, and drops (empties) each invalid field individually.
  - `<QualificationsFields value onChange />`, rendered inside `<details id="mejora">` at the end of `ProfileForm`.
  - `ProfileForm`'s `onSubmit(profile, qualifications)`; it takes a new `initialQualifications` prop.

- [ ] **Step 1: Write the failing tests**
  - `qualifications.test.ts`: `round-trips a full set`; `a browser with no saved qualifications gets empty ones`; `drops invalid saved values` (bad codes are filtered out, a negative or non-number becomes null, a non-string becomes `''`); `hasQualifications is false for the empty set and true when one field is filled`.
  - `profile-form.test.tsx`:
    - `the optional section is collapsed and labelled` — summary text exact, the details are closed, the privacy line is present.
    - `submits the qualifications with the profile` — fill years, codes (`43211500, 81111500` typed comma-separated) and the RUP radio; `onSubmit` gets them parsed.
  - `page.test.tsx`:
    - `the search request does not carry qualifications` — the `/api/matches` body has exactly the profile keys.
    - `nudges while qualifications are empty` — the list nudge text is shown, and is absent when a saved set has one field filled.
    - `opening /#mejora opens the optional section`.
- [ ] **Step 2: Run** `pnpm --filter web test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use native inputs: radio buttons for RUP, `type="number"` for numbers, a text input for codes split on commas or spaces, textareas for free text, all with `maxLength`. The page saves both objects on submit and loads both on start. The nudge links to `#mejora` and opens the form with the section expanded.
- [ ] **Step 4: Run** `pnpm --filter web test && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): optional qualifications in the profile form`

### Task 3: Chat sends qualifications and nudges

**Files:**
- Modify: `apps/web/src/app/procesos/[id]/page.tsx` (load qualifications next to the profile), `apps/web/src/components/chat-panel.tsx`
- Test: `apps/web/src/components/chat-panel.test.tsx`

**Interfaces:**
- Consumes: `loadQualifications` and `hasQualifications` (Task 2); the chat request field `qualifications` (Task 1).
- Produces: `ChatPanel` takes a new prop `qualifications: Qualifications`.

- [ ] **Step 1: Write the failing tests** in `chat-panel.test.tsx`:
  - `sends filled qualifications with each question` — the request body has `qualifications` when `hasQualifications` is true.
  - `leaves out empty qualifications`.
  - `nudges while qualifications are empty` — the exact chat nudge text, with a link whose `href` is `/#mejora`. It is not shown when filled, nor when the chat is `no-llm`.
- [ ] **Step 2: Run** `pnpm --filter web test -- chat-panel`. Expected: FAIL.
- [ ] **Step 3: Implement.** The page loads qualifications once alongside the profile and passes them down. The panel adds `qualifications` to the body only when filled, and shows the nudge next to the existing "Todavía no hay documentos leídos" hint.
- [ ] **Step 4: Run** `pnpm test && pnpm --filter api test:e2e && pnpm lint && pnpm --filter web build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): send qualifications to the chat and nudge when missing`
