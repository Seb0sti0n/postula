# Postula

Postula helps Colombian small and medium companies find SECOP II public procurement processes they
can actually bid on. It is open source and under construction.

What exists today is the data foundation: a NestJS service that mirrors every biddable open process
from [datos.gov.co](https://www.datos.gov.co/) into Postgres once a day, closes the ones that
disappear, and embeds their descriptions with BGE-M3 for search. Matching, the web app and the
per-process chat come next. The design is in
[docs/superpowers/specs/2026-11-12-postula-design.md](docs/superpowers/specs/2026-11-12-postula-design.md)
and what was learned about the data is in [docs/data-notes.md](docs/data-notes.md).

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

## License

[MIT](LICENSE)
