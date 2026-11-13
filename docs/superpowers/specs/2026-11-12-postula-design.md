# Postula — Design

**Date:** 2026-11-12
**Status:** Draft, pending owner approval
**Owner:** Sebastian Guerrero

Postula helps Colombian pymes find public procurement processes on SECOP II that they can actually bid on, and understand each one before deciding to bid.

---

## 1. Intent and why

**The problem (owner's words):** pymes search SECOP manually, and it's slow.

**Who it's for:** small and medium Colombian companies (pymes) that sell, or want to sell, to the government and have no bids team or tender consultant. Consultants who manage several pymes are a possible paid version later, and are **out of scope** for now.

**Why it exists, for the owner:** it is a public, open-source portfolio project for a full-stack developer moving toward applied AI. It must show real engineering on a real problem: data ingestion, retrieval that is measured with evals, LLM features with streaming, and a deployed product. The owner has no public work besides Ohmline, so this repo is the main public proof of AI-product skill. Code quality, README, and measured results matter as much as features.

**Prior art (found during research, features not verified hands-on):**
- *El País Licita* (Colombia, ibiDs.io): paid tender alerts by industry/keyword/region/UNSPSC, AI summaries of requirements, paid AI assistant.
- *OportunidadesCCE* (official app by Colombia Compra Eficiente): open processes with keyword, goods-type and amount filters; information only.
- *LicitaLab* (Chile): AI tender SaaS, announced expansion to Colombia.

**How Postula differs (to state plainly in the README):**
1. Open source and free for pymes.
2. Removes processes a pyme can't actually bid on (direct contracting, etc.) and distinguishes *kind of business* (e.g. building software vs reselling licences) instead of matching only on words.
3. Per-process chat that answers "do we meet the requirements?" against the company's own profile and the process documents.

## 2. Goals, non-goals, anti-goals

**Goals (MVP)**
1. A pyme completes a short first-time profile in about one minute and immediately sees a ranked list of open, biddable processes that fit its business, each with a one-line reason.
2. The pyme opens a process and asks questions about it in a chat; answers are grounded in the process data and its documents, and point out which requirements the company may not meet, or which profile data is missing to answer.
3. Matching quality is measured by an eval set that runs in CI, and the numbers are published in the README.
4. Deployed and usable by anyone through a public URL.

**Non-goals (for now)**
- Consultant / multi-client features.
- The "auditor" idea (red flags on past contracts).
- Writing or submitting bids.
- An MCP server (possible later add-on).
- Coverage of SECOP I or other procurement systems.

**Anti-goals** *(the owner didn't state these; these are my guesses, to confirm)*
- Showing processes the pyme can't bid on (direct contracting, closed, expired).
- Confident "you meet / don't meet" answers that aren't grounded in a document or the profile. When unsure, it must say so and say which data is missing.
- A long signup form that people abandon before seeing any results.
- Hammering SECOP's servers (bulk-downloading documents).

## 3. Constraints and facts about the data

Verified on 2026-11-12 against the live API (`datos.gov.co`, Socrata SODA API):

| Fact | Consequence |
|---|---|
| **Procesos** dataset `p6dx-8zbt` (≈9.4M rows) has: process id, entity, department/city, description, contracting method (`modalidad_de_contratacion`), `precio_base`, offer deadline (`fecha_de_recepcion_de`), `estado_de_apertura_del_proceso`, `fase`, `urlproceso`, bidder-count fields. | Source of open processes. |
| "Open" = `estado_de_apertura_del_proceso='Abierto'` AND `fecha_de_recepcion_de` in the future AND method not `Contratación directa` / `Solicitud de información a los Proveedores` → **≈3,400 biddable processes** right now. ~180k rows are "Abierto" in total, mostly direct contracting. | Small dataset; daily sync is cheap. Filtering non-biddable rows is a product feature. |
| **98.7% of open processes have no UNSPSC code** (`codigo_principal_de_categoria = 'UNSPECIFIED'`). | Matching must work from the description text; category codes can't be a database filter. |
| The same process appears in several rows (e.g. 4 identical rows for one vehicle-maintenance process). | The sync must remove duplicates (exact rule left to the builder, e.g. on process id or on entity + description + deadline). |
| Large aggregate queries over the whole dataset time out (>2 min). | Never query the API live from the app; sync a filtered slice into our own Postgres. |
| **Contratos** dataset `jbjy-vk9h` has awarded contracts with contractor, value, method, `urlproceso`, and appears to have the category code filled in (not checked how complete). | Context for each process ("who usually wins this, for how much"), and maybe the source for the category list (see 4.2). |
| **Documents:** datasets "SECOP II - Archivos Descarga Histórico <year>" (2026: `dmgg-8hin`) list each file with a `proceso` id and a `url_descarga_documento`. Downloading works with browser-like headers (200, real PDF); the default curl user agent gets **403** from SECOP's firewall. | Documents are fetched on demand, one process at a time, when a user opens it. The firewall may start blocking at any time, so there's a fallback (user uploads the PDF). |
| **Not verified:** how quickly a new process's documents appear in the documents dataset; whether the documents' `proceso` id joins cleanly to the processes dataset. | The first build step checks both (see 7). |
| No app token was used in testing; without one, the API throttles. | Use a free Socrata app token. |

**Other constraints**
- UI in Spanish (the users are Colombian pymes). Code, comments and docs in English (the owner's convention in Ohmline).
- **Open source wherever it works properly** (owner's requirement). The exception is the LLM, which stays swappable (see 5).
- Runs on the owner's laptop: Linux, 16 cores, 14 GB RAM, **no GPU**, Node 22, pnpm, Docker. Measured: BGE-M3 embeddings on CPU take **~15 min for 3,403 descriptions**.
- Low running cost: the owner is an individual. Free or cheap tiers only.

## 4. What the owner decided

### 4.1 Matching: AI turns the profile into a search, documents are read only on demand
Owner's design: at matching time, use the company data to build filters and queries. Do **not** read documents during matching. The heavy LLM use happens when the user opens a process and asks questions.

### 4.2 Profile: a category list plus a free-text box, progressively filled
- **First visit, key questions only:**
  - **What you sell:** pick up to 3 categories from a searchable list (my call: about 40 common public-procurement categories, each mapped behind the scenes to UNSPSC families). Each category comes with a curated keyword set.
  - **A free-text box** to describe the offer in your own words.
  - **Departments** where the company can work.
  - **Contract size** it can handle (budget range).
- **Later, "improve your results" (optional, suggested):** RUP registration and RUP UNSPSC codes; past contracts and years of experience; financial indicators (assets, liquidity, debt ratio); team size and certifications.
- **The nudge:** the app shows that results may be less accurate without the full profile (e.g. a banner in the list and in the chat). When the chat can't answer "do we meet this?", it names the missing profile data.
- The category list should separate *kinds of business* that share vocabulary (e.g. "Desarrollo de software a la medida" vs "Venta de licencias de software"; "Distribución de medicamentos" vs "Prestación de servicios de salud"). This came out of the spike as the main source of bad matches.
- *To check:* the owner's guess that RUP UNSPSC classification lines up with the codes pliegos require, and whether the contracts dataset can produce the category list from the most common categories in real awards.

### 4.3 Retrieval is measured, not assumed
The owner asked to measure keywords against embeddings. A throwaway spike (8 sample pymes, 3,403 open processes, top 15 per method, relevance judged by Claude) gave:

| | Keywords | Embeddings (BGE-M3) | Keywords + embeddings |
|---|---|---|---|
| Relevant in top 15 | 64% | 57% | **68%** |
| Share of all relevant found | 55% | 49% | **58%** |

Conclusions that shape the design:
- Each method fails in different places, and combining them is a little better.
- The largest errors are about the *kind of business* (licence resale returned for a software developer; health services returned for a medicine distributor). Neither method fixes this. An LLM re-ranking step does, and the category list (4.2) helps.
- Spike caveats: small sample, the same model wrote the keywords and judged, and recall only counts relevant items that some method surfaced. The real eval set replaces it.

**Resulting pipeline:**
1. Keyword search (category keyword sets + LLM-expanded terms from the free text, accent-insensitive) and embedding search, filtered by department, budget and "biddable".
2. Merge into about 50 candidates.
3. LLM re-ranks and drops what doesn't fit, writing a one-line reason for each match in Spanish. The reasons stream to the screen.

The eval set decides the final mix (e.g. whether embeddings earn their place, how many candidates, which model re-ranks).

### 4.4 Per-process chat
- When the user opens a process: show its data (entity, object, method, budget, deadline, link to SECOP), then fetch its documents on demand.
- Chat answers questions about **that one process**, grounded in its documents, its data and the company profile. It cites the document it answered from.
- **Fallback when download fails:** ask the user to download the pliego from the SECOP page (link provided) and upload it in the chat.
- Downloaded and parsed documents are cached so a process's documents are fetched at most once.

### 4.5 Stack decisions the owner made
- **Vercel AI SDK** for LLM calls, streaming and the chat UI (owner approved after explanation).
- **Docker only where it helps:** Postgres + pgvector (and Ollama) in Docker Compose. The NestJS and Next.js apps run natively during development, as the owner works at Afrus.
- **Open source wherever it works properly.**
- **Name:** Postula. **New repo** at `~/project/postula`, separate from the job-search workspace.

## 5. My calls (the owner should check these)

| Area | Choice | Reason |
|---|---|---|
| Backend | **NestJS** (TypeScript) — scheduled SECOP sync, matching, AI calls, document fetching | The owner's main stack. |
| Frontend | **Next.js** (React) | Closes a gap that appears in the owner's job applications. |
| Database | **Postgres + pgvector** | One database for processes, profiles, embeddings, chat history. |
| Embeddings | **BGE-M3 via Ollama** (open source, multilingual, CPU) | Measured in the spike; replaces a paid embedding API. Only new/changed processes are embedded daily; the first full load runs in the background. |
| LLM | **Swappable through the AI SDK.** Default: Claude. Alternative: an open-weight model (e.g. Qwen or Llama via Ollama or a hosted provider). | Open models are weakest at long Spanish documents and reasoning, and self-hosting one needs a GPU. The evals compare both, and the README reports the result. |
| Monorepo | **pnpm workspaces**: `apps/api`, `apps/web`, plus a shared package only if needed | Owner already uses pnpm. |
| Evals | Golden set of sample pymes with judged relevant processes, run in **GitHub Actions** on every PR; reports precision/recall of matching. An LLM judges relevance; the owner reviews a sample to confirm the judge agrees with them. | Turns "the matching works" into a number. |
| Hosting | **One cheap VPS + Docker Compose, managed with Coolify** (open source). Fallback if a VPS is too heavy for Ollama: Vercel (web) + Railway/Fly (API) + Neon (Postgres). | Fits "open source where it works" and closes the Docker/cloud gaps. Not confirmed with the owner. |
| Accounts | Needed to save a profile across visits. Simplest secure option left to the builder (e.g. email magic link). | Not discussed. |
| Sync slice | All departments, only processes that are biddable now, plus contract history for context (period left to the builder; 1–2 years suggested). | Open processes are small (~3,400). |
| Being polite to SECOP | Use an app token; daily sync; documents fetched only when a user opens a process; identify the client honestly (see 5.1); cache everything. | Avoid being blocked and avoid load on a public service. |

### 5.1 Settled after the builder review (my calls)
- **Query-time embeddings:** each search embeds one short text (the profile query) live with BGE-M3. That is fast on CPU. Ollama with BGE-M3 needs about 1.2 GB of RAM, so the VPS must have **4–8 GB of RAM** to run Postgres, Ollama, the API and the web app together.
- **Evals in CI:** every PR runs the keyword and embedding stages, plus the LLM re-rank using **cached LLM responses** (no API key in PR CI, so it's safe for forks of a public repo). The full eval with live LLM calls runs nightly or on demand, from the owner's machine or a protected workflow.
- **Success bar:** the spike's 68% / 58% is a rough reference only, because it used a different method. Success means **honest, reproducible numbers** on a **frozen snapshot** of open processes, measured the same way every time, and improving across versions. The README reports those numbers.
- **Open vs. closed model comparison:** not part of the MVP. The LLM stays swappable through the AI SDK. The comparison is a later add-on.
- **Fetching documents (owner to confirm):** the client identifies itself honestly (no browser impersonation to get past SECOP's firewall). If SECOP refuses the download, **uploading the pliego is the normal path**, not an edge case: the chat shows the SECOP link and an upload box. A request to Colombia Compra Eficiente for proper access is optional and can happen in parallel. The design must not depend on automatic download working.
- **Timeline:** none set by the owner. The build order (section 7) is arranged so each step leaves something working. If time runs short, cut from the end: OCR, contract-history context, the optional profile, and a smaller eval set (minimum about 15 pymes).

### 5.2 Budget and degraded mode (owner decided)
- **The owner pays for the LLM. Cap: USD 10 per month.** The demo is temporary: the owner runs it for a period, then shuts it down.
- **When the budget runs out, the app keeps working without the LLM** (owner's requirement):
  - **Matching** falls back to keyword + embedding search (both free and local). No LLM re-rank and no one-line reasons. A notice says results are less precise right now.
  - **Profile → search terms** falls back to the category's curated keyword sets plus the free text as-is.
  - **Process page** still shows the data, the documents list and the SECOP link. **The chat is disabled**, with a message explaining why.
- **How the cap is enforced (my calls):**
  - Record token usage on every LLM call (the AI SDK reports it) and convert it to USD with the model's price.
  - Switch to degraded mode at about USD 9 to leave a margin.
  - Also set a hard spend limit in the LLM provider's console as a backstop.
  - Limit LLM use per user/IP per day, so one visitor can't spend the whole month.
  - Cache re-rank results per (profile, day), so repeating a search costs nothing.
  - The default model is a cheap one, upgraded only where the evals show it's needed.
  - Searches work anonymously; the chat requires an account (magic link), to limit abuse.
- **Since the demo will be shut down, the repo must stand on its own:**
  - a README with a demo GIF or video, screenshots, the eval numbers and the architecture;
  - `docker compose up` plus a seed snapshot, so anyone can run it locally;
  - degraded mode also covers "no API key configured", so it runs locally for free.

## 6. Left to the builder
- Database schema, module layout, API shape.
- Exact dedup rule, keyword normalization, candidate count, re-ranking prompt.
- Document parsing approach (PDF text extraction; scanned PDFs may need OCR, which can be a later step).
- The UI design, within: Spanish, mobile-friendly, list-first (not chat-first) home screen, a one-minute first-time profile.
- Eval set size (suggest 25–40 sample pymes across the category list).

## 7. Suggested order
1. **Data checks** (half a day): documents → processes join; how quickly documents appear for new processes; how complete the category code is in the contracts dataset.
2. **Sync + storage:** daily sync of biddable processes (with dedup) and contract history into Postgres; embeddings.
3. **Category list + eval set** (before tuning matching).
4. **Matching pipeline** (4.3) with the evals in CI.
5. **Web:** profile → match list with streamed reasons.
6. **Process page + chat** (4.4) with the upload fallback.
7. **Optional profile** + "improve your results" nudges.
8. **Deploy**, then a README with a demo GIF, architecture, eval numbers, and a "how I built it with Claude Code" section.

## 8. Success
- A pyme gets relevant, biddable matches in under a minute from first visit.
- Matching precision and recall are measured and published, and improve over the spike baseline (68% / 58%).
- The chat answers requirement questions with citations, and says when it doesn't know.
- Public repo and live demo.
- *(Owner's goal, later)* 2–3 real pymes try it and give feedback. Candidate source: companies listed as winners in SECOP data.
