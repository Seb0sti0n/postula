# Entity contract history — Design

Date: 2026-12-02. Extends [the Postula design](2026-11-12-postula-design.md), sections 3 and 7.

## Intent

The Postula spec asks for "context for each process: who usually wins this, for how much". A pyme
looking at a process wants to judge its chances before spending days on a bid: does this entity
hire pymes, who keeps winning here, and how big are its contracts. The owner chose to answer this
with **the contracting entity's own history**, not with similar contracts across all entities
(that would mean syncing about 150,000 contracts a year; it can come later).

## Goals, non-goals, anti-goals

- **Goal:** the process page shows a short summary of the entity's past competitive contracts:
  how many, how many went to pymes, the typical value, and the top winners.
- **Non-goals:** similar contracts at other entities; history older than the window below; using
  the history in matching or in the chat; a page per entity or per winner.
- **Anti-goals:** a slow datos.gov.co delaying the process page; counting direct contracting
  (a pyme could not have competed for it, so it would mislead about its chances); hammering
  datos.gov.co (one lookup per entity per day at most).

## Data (checked on 2026-12-02)

- Contracts dataset `jbjy-vk9h` (datos.gov.co, SECOP II contracts). Fields used:
  `codigo_entidad`, `fecha_de_firma`, `modalidad_de_contratacion`, `proveedor_adjudicado`,
  `es_pyme` (`Si`/`No`), `valor_del_contrato`.
- **Entity names do not always match** between the processes dataset and the contracts dataset
  (`MINISTERIO DE JUSTICIA Y DEL DERECHO..` vs `...DERECHO.`), but **`codigo_entidad` does**, in
  both. So processes must store `codigo_entidad`; matching is on that code only. The processes
  dataset has the field under the same name, filled in for all 2,103 biddable processes.
- **The two datasets name contracting methods differently.** The contracts dataset has plain
  `Contratación régimen especial` (289,360 contracts since 2025, mostly direct awards under an
  entity's own rules), which the processes exclusion list does not cover. So the history uses an
  **allow-list**, not the sync's exclusion list.
- SoQL computes what is needed server-side, in two requests per entity:
  - totals: `count(*)`, `sum(case(es_pyme="Si",1,true,0))`, `median(valor_del_contrato)`;
  - top winners: `$group=proveedor_adjudicado, es_pyme`, `count(*)`, `sum(valor_del_contrato)`,
    `$order=n DESC, total DESC`, `$limit=5`.
  Example, Municipio de Cogua since 2025-01-01: 111 contracts, 67 winners, 92 to pymes.

## Decisions (owner-approved)

- **Approach A: a live lookup per entity, cached for a day** (not a daily bulk sync of contracts).
- **Which contracts:** competitive ones only, signed since January 1 of the previous year in
  Bogota time (one to two years of history). *My call, from the data above:* an allow-list of the
  contracts dataset's competitive methods, exactly: `Mínima cuantía`, `Selección Abreviada de Menor
  Cuantía`, `Selección abreviada subasta inversa`, `Concurso de méritos abierto`, `Licitación
  pública`, `Licitación pública Obra Publica`, `Contratación régimen especial (con ofertas)`,
  `Licitación Pública Acuerdo Marco de Precios`, `Seleccion Abreviada Menor Cuantia Sin
  Manifestacion Interes`. The rest (direct contracting in both spellings, plain régimen especial,
  sales of State assets) is excluded.
- **Typical value** is the median. **Top winners:** 5, ranked by number of contracts, then total
  value; each shows its contract count, total value and a "(pyme)" tag when `es_pyme` is `Si`
  (any other value, or none, counts as not a pyme). *My call:* contracts without a winner name are
  counted in the totals but left out of the top winners.
  Names are shown as SECOP publishes them (public procurement data, sometimes individuals).
- **Loads separately:** its own endpoint, fetched by the page after the process loads, so the
  process data and documents never wait for it.
- **Caching and limits:** a summary is reused for 24 hours; a failed lookup is retried after an
  hour (same timings as the document list); each lookup that actually calls datos.gov.co takes
  one unit of a new per-connection daily quota of 50 (`quotaKey(req.ip)`, an `LlmQuota` instance
  like the others, in memory, reset on restart). *My calls:* a cache hit costs nothing; visitors
  waiting on the same in-flight lookup share it, and only the visitor who started it is charged.
  When a refresh is due but fails or the quota is spent, the endpoint keeps serving the last good
  summary, however old; the failure time is stored apart from the summary so the hour's backoff
  never erases it. With no summary at all, it says it could not check.
- *My call:* the history is the entity's, not tied to the process being viewed (it may include
  contracts from this process's own earlier rounds).
- **Every request** to datos.gov.co sends the honest `USER_AGENT` (and `X-App-Token` when
  configured) and the 8-second timeout the documents client uses.

## What the page shows

Between the process data and the documents:

```
Historial de MUNICIPIO DE COGUA
Desde enero de 2025 firmó 111 contratos por convocatoria
abierta; 92 fueron con pymes. Valor típico: $ 27.000.000.

Quién gana más seguido
• TRAESCAR SAS (pyme)             5 contratos · $ 345 millones
• ...                                         (top 5)
```

- The heading uses the entity name as stored on the process.
- "Desde enero de <año>" is the window start; amounts use the app's existing COP formatting.
- While loading: "Cargando historial…" in a polite live region.
- No contracts in the window: "Esta entidad no tiene contratos por convocatoria abierta desde
  <año>."
- Lookup failed or quota spent with nothing cached: "No pudimos consultar el historial de esta
  entidad por ahora."
- A process without an entity code (synced before this change) shows no section; the next daily
  sync fills the code in, because the sync rewrites all synced columns of existing rows.
- Works at phone width; UI copy in Spanish.

## Constraints

- Plan's usual rules: Spanish UI copy, English code and commits, no Claude attribution in commits,
  tests first, migrations additive only, never rewrite the dev database's processes outside the
  sync.
- No new dependencies.

## Left to the builder

- Table and column names, the endpoint path and response shape (mirror it in
  `apps/web/src/lib/api-types.ts`), and whether the summary is stored as columns or JSON.
- How the web page fetches and renders the section, following the existing process page patterns.
- Whether concurrent first lookups of one entity share one call (the document list does this with
  an in-flight map; recommended).
