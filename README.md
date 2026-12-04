# Postula

[![CI](https://github.com/Seb0sti0n/postula/actions/workflows/ci.yml/badge.svg)](https://github.com/Seb0sti0n/postula/actions/workflows/ci.yml)

Postula helps Colombian small and medium companies find SECOP II public procurement processes they
can actually bid on. It is open source and under construction.

<p align="center">
  <img src="docs/demo.gif" width="400" alt="A pyme picks its activity, sees matching open processes, and opens one to see the entity's contract history">
</p>

<sub>Recorded locally in free mode (no Anthropic key): results are not AI-ranked and the chat is off.</sub>

What exists today:

- A NestJS service that mirrors every biddable open process from
  [datos.gov.co](https://www.datos.gov.co/) into Postgres once a day, closes the ones that
  disappear, and embeds their descriptions with BGE-M3 for search.
- Matching, which ranks open processes for a company profile and explains each match.
- A Next.js web app that streams the results.
- A page per process with its data, its SECOP documents and a chat that answers from them. The
  first visit tries to read up to 8 of the process's PDFs (the likeliest pliegos first), and anyone
  can upload a PDF. Since December 2026 SECOP's firewall blocks automatic downloads from clients
  that don't run JavaScript, and Postula doesn't pretend to be a browser, so for now the pliego
  has to be uploaded. Answers cite the document and page, and say so when the documents don't
  cover the question.
- On each process page, the contracting entity's track record: its competitive contracts since
  January of last year, how many went to pymes, the typical value and who wins most often.
- An optional "improve your results" profile (RUP, experience, financial indicators,
  certifications) that the chat uses to judge whether the company meets a process's requirements.

The design is in
[docs/superpowers/specs/2026-11-12-postula-design.md](docs/superpowers/specs/2026-11-12-postula-design.md)
and what was learned about the data is in [docs/data-notes.md](docs/data-notes.md).

## How it works

```mermaid
flowchart LR
  socrata[(datos.gov.co<br>SECOP II datasets)] -- daily sync --> db[(Postgres + pgvector)]
  ollama[Ollama<br>BGE-M3 embeddings] --> db
  web[Next.js web app] -- /api --> api[NestJS API]
  api --> db
  api --> ollama
  api -- on first visit --> secop[SECOP document files]
  api -- budgeted calls --> claude[Claude]
```

- **Sync.** Once a day the API reads the processes dataset, keeps only the ones a pyme can bid on
  now, closes the ones that disappeared, and embeds new or changed descriptions with BGE-M3.
- **Matching.** A company profile (categories, a free-text description, departments, budget)
  becomes a search: vector search and keyword search each return candidates, reciprocal rank fusion
  merges them into 50, and Claude re-ranks them, streaming each match with a one-line reason.
  Without Claude the fused list is shown as is. Letting Claude expand the description into extra
  search terms first is built and measured in the evals, but not switched on in the app.
- **Documents.** The first visit to a process lists its files from SECOP's documents datasets and
  reads up to 8 PDFs in the background, one download at a time. The text is split into page-numbered
  chunks indexed for Spanish full-text search.
- **Chat.** A question is matched against those chunks; the 8 best excerpts and the process data go
  to Claude, which answers citing each excerpt as `[n]`. Document text is treated as untrusted data
  in the prompt.
- **Cost guard.** Every model call goes through one ledger that records its cost and refuses new
  calls at 90% of the monthly budget; each connection also has daily limits. The NDJSON streams
  report why the app fell back to free mode, and the pages say so.

## Setup

You need Node 22 or newer, pnpm 12 and Docker.

```bash
cp .env.example .env
docker volume create spike-ollama            # holds the embedding model; kept outside Compose so it survives `down -v`
docker compose up -d                         # Postgres 18 + pgvector on 5432, Ollama on 11434
docker compose exec ollama ollama pull bge-m3   # 1.2 GB, once
pnpm install
pnpm db:migrate
pnpm test
pnpm sync
```

`pnpm sync` runs one sync and one embedding pass, prints a JSON report and exits. It exits with
status 1, changing nothing, if SECOP cannot be read or returns no biddable processes. The first
embedding pass takes about 15 minutes on a CPU; later runs only embed what changed. While the API
is running (`pnpm --filter api start`), the same job runs every day at 05:00 Colombian time
(`SYNC_CRON`).

### Using a Postgres you already run

If port 5432 is taken by your own Postgres, either start the Compose database on another port
(`DB_PORT=5435 docker compose up -d` and change the two URLs in `.env`), or use your server and
start only Ollama (`docker compose up -d ollama`). Your server needs the
[pgvector](https://github.com/pgvector/pgvector) extension and this one-time setup:

```sql
CREATE ROLE postula LOGIN PASSWORD 'postula';
CREATE DATABASE postula OWNER postula;
CREATE DATABASE postula_test OWNER postula;
\c postula
CREATE EXTENSION IF NOT EXISTS vector;
\c postula_test
CREATE EXTENSION IF NOT EXISTS vector;
```

### Socrata app token

`SOCRATA_APP_TOKEN` is optional. Without it datos.gov.co throttles requests, which the daily sync
(a handful of requests) tolerates. Get a free token from your datos.gov.co developer settings and
put it in `.env` to lift the limit.

### Web app

`pnpm dev` starts the API on port 3000 and the web app on port 3001; open http://localhost:3001.
The web app forwards `/api/*` to `API_URL` (default `http://localhost:3000`), so the browser only
talks to one origin. `pnpm test`, `pnpm lint` and `pnpm build` cover both apps.

### AI, budget and limits

- `ANTHROPIC_API_KEY` is optional. Without it the app runs in free mode: results are not ranked by
  AI, the chat is off, and the pages say so. Process data and documents still work.
- `LLM_MONTHLY_BUDGET_USD` (default 10) caps the monthly spend; calls stop at 90% of it and the app
  falls back to free mode. Also set a spend limit in the Anthropic console.
- Daily limits per connection: `LLM_MATCHES_PER_IP_PER_DAY` AI searches (default 20) and
  `LLM_CHAT_MESSAGES_PER_IP_PER_DAY` chat messages (default 30). Fixed in code: 10 uploads and 50
  newly opened processes (each starts document downloads from SECOP).
- Behind a reverse proxy, set `TRUST_PROXY=true` so the limits see each visitor's address; keep
  the API itself private. See the comment in `.env.example`.

## Deploy

`docker-compose.prod.yml` runs the whole stack from the `Dockerfile`: the web app, the API,
Postgres with pgvector and Ollama. Only `web` (port 3001) is public; the rest stay on the internal
network. On Coolify, create a Docker Compose resource from this repo with that file, give `web`
the domain, and set `POSTGRES_PASSWORD` (plus `ANTHROPIC_API_KEY` and `SOCRATA_APP_TOKEN` when you
have them).

- The first start downloads the embedding model (1.2 GB) and runs the migrations; the API waits for
  both. Plan for about 4 GB of RAM.
- The database starts empty. Run the first sync once, from the API container:
  `node dist/cli/sync.js` (about 15 minutes, mostly embeddings). After that it runs daily at 05:00
  Colombian time.
- The web image bakes the API's address in at build time (`API_URL` build argument, set in the
  compose file).

## CI

Every push runs lint, the unit and integration tests, the API end-to-end tests (against Postgres
with pgvector) and both builds. The matching eval is not in CI yet: it needs the API key for the
model calls it hasn't cached.

## Evals

Matching quality is measured offline against a frozen copy of the open processes,
`apps/api/evals/snapshot/` (4,016 processes from 2026-11-16, with their embeddings). It is a plain
gzip file in git, not Git LFS: at 17.5 MB it is well under GitHub's limits, and LFS would charge every
CI checkout against a 1 GB monthly bandwidth quota. Most of the size is the embeddings, which
compress poorly. Re-freeze only when the eval truly needs newer data: each re-freeze adds its full
size to the repository history.

## How the sync behaves

- A process is biddable when it is open, its offer deadline is in the future (Colombian time) and
  its contracting method is not direct contracting (with or without collected offers), a request
  for information, or a sale of the State's own assets (enajenación).
- Every page is fetched before anything is written. If a page fails, or the source comes back
  empty, the run stops and no process is closed.
- A process that stops being listed is marked closed, not deleted, and reopens if it is listed again.
- If SECOP suddenly lists fewer than half of the processes that were open, the source is presumed
  truncated: the run stores what it got and closes only processes whose deadline has passed.
- Postula identifies itself honestly to SECOP (`User-Agent: Postula/0.1`) and never impersonates a
  browser.

## How I built it with Claude Code

Postula is built with [Claude Code](https://claude.com/claude-code), with me deciding what to build
and reviewing the result. The process, all of it in this repository:

1. **A written design first.** [The spec](docs/superpowers/specs/2026-11-12-postula-design.md)
   records what I decided (who it is for, how matching should work, the budget and degraded mode)
   and what was left to the builder, before any code.
2. **One plan per part.** Each part (data, matching and evals, web, process chat) has a plan in
   [docs/superpowers/plans](docs/superpowers/plans) with exact interfaces, copy and named tests.
3. **One agent per task, then a review.** A fresh agent implements each task test-first and commits;
   a second agent reviews it against the plan and for quality, and the first one fixes what it finds.
   After the last task, the strongest available model reviews the whole branch.
4. **Real bugs caught by review**, for example: an abandoned AI stream that cost nothing on the
   budget ledger, PDFs past the per-process cap that showed "reading" forever, and two simultaneous
   visits downloading the same SECOP files twice. Each fix came with a test that failed first.
5. **CI on every push**, so a green check means lint, every test suite and both builds passed.

## License

[MIT](LICENSE)
