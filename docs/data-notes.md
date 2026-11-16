# SECOP data notes

Findings from the checks in `scripts/data-checks/`, run on **2026-11-15** (about 21:30 Bogota time)
against `www.datos.gov.co` with the client identified as `Postula/0.1` and no app token.
Later parts of the project read this file before building on the data.

## Status: the processes dataset was truncated on the day of the checks

**Resolved on 2026-11-16:** by 12:39 Bogota time `p6dx-8zbt` held 8,983,284 rows, the newest published
2026-11-15. Checks 1 and 2 were re-run on biddable processes (below), and the first real sync is in
section 6. The rest of this section records the outage.

`p6dx-8zbt` (SECOP II - Procesos de Contratación) held **1,000 rows** instead of the ≈9.4M seen on
2026-11-12. The rows were published between 2016-06 and 2024-12-10 and none has a future deadline, so
the biddable filter returned **0 processes**. The dataset metadata reports `rowsUpdatedAt`
2026-11-15T06:19Z, which points to a failed or partial publisher load. The contracts dataset
(5.72M rows) and the 2026 documents dataset (36.65M rows) were healthy.

Consequences:

- Checks 1 and 2 ran on **2024 rows that were still present**, not on biddable processes. They must be
  re-run with the default filter once the dataset is restored.
- The sync has to survive this, and does: an empty result aborts the run and changes nothing, and a
  result with fewer than half of the stored open processes only closes those past their deadline
  (`sourceTruncated: true` in the sync report).

## 1. Documents → processes join

```bash
./01-docs-join.sh                      # biddable processes vs 2026 documents: 0 processes, could not run
SAMPLE_WHERE="fecha_de_publicacion_del >= '2024-03-01T00:00:00' AND modalidad_de_contratacion != 'Contratación directa'" \
DOCS=nbae-kzan ./01-docs-join.sh       # 20 rows from March 2024 vs 2024 documents
```

| Process field | Example | Processes with documents |
|---|---|---|
| `id_del_proceso` | `CO1.REQ.5892383` | 0 / 20 |
| `id_del_portafolio` | `CO1.BDOS.5775279` | **19 / 20** |
| notice UID in `urlproceso` | `CO1.NTC.…` | 0 / 20 |

**Re-run on 2026-11-16 with the default filter** (20 biddable processes, lowest ids, against the
2026 documents dataset): `id_del_proceso` 0/20, **`id_del_portafolio` 15/20**, notice UID 0/20. The 5
without documents had none in the 2025 dataset either (`h4m3-b4e2`, 0/20).

**Conclusion:** the documents dataset's `proceso` column is the process's `id_del_portafolio`. The
sync stores it as `portfolio_id`. Confirmed on biddable processes: about a quarter of them have no
documents in the open-data copy yet, so the per-process page cannot rely on it and the upload
fallback (spec 5.1) is a normal path.

Documents are split by upload year, so a lookup must query the right dataset(s):
2026 `dmgg-8hin`, 2025 `h4m3-b4e2`, 2024 `nbae-kzan`, 2023 `3skv-9na7`, 2022 `kgcd-kt7i`,
2021 and earlier `f8va-cf4m`.

## 2. Documents latency

```bash
SAMPLE_WHERE="…same as above…" DOCS=nbae-kzan ./02-docs-latency.sh
```

- 19 of 20 processes had documents; 1 had none.
- Days between publication and the first document's `fecha_carga`: median **0** (18 at 0 days, one at −2).
- `fecha_carga` has day precision only (midnight UTC, shown as 19:00 Bogota on the previous day).
- On 2026-11-15 the newest `fecha_carga` in the 2026 dataset was 2026-11-13, so the dataset itself
  ran one to two days behind.

**Re-run on 2026-11-16 on biddable processes:** 15 of 20 had documents; delays (days) were 0 for 12,
then −2, −91 and −145 (documents uploaded before the process was published, e.g. pre-tender
studies). Median **0**. The newest `fecha_carga` in the 2026 dataset was 2026-11-15, one day behind.

**Conclusion:** entities upload documents on the day they publish, and the open-data copy lags by
about one day. Confirmed on biddable processes.

## 3. Category codes in the contracts dataset

```bash
./03-contract-categories.sh
```

Contracts in `jbjy-vk9h` signed since 2025-01-01 in Distrito Capital de Bogotá, Antioquia and Boyacá:
**787,964 rows, 2,983 `UNSPECIFIED`, none empty → 99.6% filled.** The department value for Bogotá is
`Distrito Capital de Bogotá`, not `Bogotá D.C.`.

Top 40 values of `codigo_de_categoria_principal`:

| # | Code | Contracts | # | Code | Contracts |
|---|---|---|---|---|---|
| 1 | V1.80111600 | 310,868 | 21 | V1.80111604 | 3,380 |
| 2 | V1.80111701 | 54,082 | 22 | V1.80111607 | 3,345 |
| 3 | V1.80111500 | 45,870 | 23 | V1.80161501 | 3,326 |
| 4 | V1.80111620 | 42,718 | 24 | V1.72101500 | 3,080 |
| 5 | V1.80111601 | 25,005 | 25 | V1.93151507 | 3,031 |
| 6 | V1.80161500 | 20,508 | 26 | UNSPECIFIED | 2,983 |
| 7 | V1.85101600 | 16,817 | 27 | V1.80121704 | 2,543 |
| 8 | V1.93151500 | 14,113 | 28 | V1.80111501 | 2,524 |
| 9 | V1.85101604 | 10,893 | 29 | V1.83111800 | 2,288 |
| 10 | V1.86101710 | 6,915 | 30 | V1.93141702 | 2,255 |
| 11 | V1.86101808 | 6,845 | 31 | V1.80131502 | 2,206 |
| 12 | V1.80111700 | 5,281 | 32 | V1.80121601 | 2,001 |
| 13 | V1.80101600 | 5,050 | 33 | V1.93151501 | 1,815 |
| 14 | V1.81101500 | 4,906 | 34 | V1.77101701 | 1,771 |
| 15 | V1.80101604 | 4,719 | 35 | V1.93141501 | 1,759 |
| 16 | V1.80101500 | 4,566 | 36 | V1.80111614 | 1,619 |
| 17 | V1.80161504 | 4,295 | 37 | V1.85101701 | 1,591 |
| 18 | V1.80131500 | 4,097 | 38 | V1.93141506 | 1,580 |
| 19 | V1.85101601 | 3,992 | 39 | V1.80101509 | 1,565 |
| 20 | V1.93141500 | 3,900 | 40 | V1.85121600 | 1,321 |

**Conclusion:** the code is reliable in contracts, so contracts can supply the category list. The raw
ranking is dominated by UNSPSC family `8011` (human resources services, which includes temporary
personnel): the five most common codes are all in that family and cover 61% of the rows. In SECOP these are typically individual service contracts
awarded directly (not verified here). Part 2 must exclude direct
contracting before ranking categories.

## 4. Honest download

```bash
./04-honest-download.sh
```

Two downloads from `community.secop.gov.co/Public/Archive/RetrieveFile/Index`, both on 2026-11-15:

| User-Agent | Document | Result |
|---|---|---|
| `Postula/0.1 (+https://github.com/<owner>/postula)` (placeholder, before the repo had an owner) | `DocumentId=875692167` | **HTTP 200**, `application/pdf`, 571,195 bytes (equal to the dataset's `tamanno_archivo`), `%PDF-1.7` |
| `Postula/0.1 (+https://github.com/Seb0sti0n/postula)` (what the code sends now) | `DocumentId=742383472` | **HTTP 200**, `application/pdf`, 245,452 bytes, `%PDF-1.7` |

**Conclusion:** SECOP serves documents to an honestly identified client; the 403 seen on 2026-11-12
was specific to curl's default user agent. One request proves nothing about rate limits, so the
upload fallback stays in the design.

## 5. UNSPSC families of competitive contracts

```bash
./05-category-families.sh
```

Run on 2026-11-15 in one request (≈3 s, no narrowing needed). Contracts in `jbjy-vk9h` signed since
2025-01-01, all departments, with `modalidad_de_contratacion` in: Mínima cuantía, Selección Abreviada
de Menor Cuantía, Selección abreviada subasta inversa, Concurso de méritos abierto, Licitación
pública, Licitación pública Obra Publica, Contratación régimen especial (con ofertas), Licitación
Pública Acuerdo Marco de Precios, Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes.
**149,300 contracts** in 7,685 distinct codes; 7,858 (5.3%) are `UNSPECIFIED`. Codes rolled up to
the family (`V1.80111600` → `8011`); share is of all 149,300.

| # | Family | Contracts | Share | # | Family | Contracts | Share |
|---|---|---|---|---|---|---|---|
| 1 | 7210 | 8,437 | 5.7% | 41 | 9011 | 777 | 0.5% |
| 2 | 9314 | 5,017 | 3.4% | 42 | 4619 | 775 | 0.5% |
| 3 | 8011 | 4,751 | 3.2% | 43 | 3912 | 761 | 0.5% |
| 4 | 8413 | 4,097 | 2.7% | 44 | 8610 | 754 | 0.5% |
| 5 | 8110 | 4,089 | 2.7% | 45 | 9014 | 748 | 0.5% |
| 6 | 8010 | 4,075 | 2.7% | 46 | 4010 | 732 | 0.5% |
| 7 | 7811 | 3,862 | 2.6% | 47 | 8212 | 728 | 0.5% |
| 8 | 9010 | 3,856 | 2.6% | 48 | 7212 | 725 | 0.5% |
| 9 | 7215 | 3,744 | 2.5% | 49 | 5020 | 721 | 0.5% |
| 10 | 7818 | 3,376 | 2.3% | 50 | 4322 | 688 | 0.5% |
| 11 | 5310 | 2,882 | 1.9% | 51 | 2711 | 650 | 0.4% |
| 12 | 8111 | 2,829 | 1.9% | 52 | 4110 | 626 | 0.4% |
| 13 | 8014 | 2,812 | 1.9% | 53 | 1012 | 605 | 0.4% |
| 14 | 8512 | 2,750 | 1.8% | 54 | 8016 | 581 | 0.4% |
| 15 | 1510 | 2,445 | 1.6% | 55 | 5512 | 571 | 0.4% |
| 16 | 4321 | 2,212 | 1.5% | 56 | 4810 | 520 | 0.3% |
| 17 | 7214 | 2,142 | 1.4% | 57 | 5611 | 520 | 0.3% |
| 18 | 8114 | 2,100 | 1.4% | 58 | 1512 | 500 | 0.3% |
| 19 | 1411 | 2,044 | 1.4% | 59 | 4910 | 500 | 0.3% |
| 20 | 4323 | 1,911 | 1.3% | 60 | 8013 | 473 | 0.3% |
| 21 | 9313 | 1,871 | 1.3% | 61 | 5216 | 452 | 0.3% |
| 22 | 4412 | 1,692 | 1.1% | 62 | 7011 | 449 | 0.3% |
| 23 | 4618 | 1,591 | 1.1% | 63 | 9413 | 446 | 0.3% |
| 24 | 8210 | 1,408 | 0.9% | 64 | 3911 | 442 | 0.3% |
| 25 | 4111 | 1,298 | 0.9% | 65 | 7012 | 437 | 0.3% |
| 26 | 8510 | 1,236 | 0.8% | 66 | 9512 | 432 | 0.3% |
| 27 | 4713 | 1,131 | 0.8% | 67 | 9210 | 425 | 0.3% |
| 28 | 4410 | 1,129 | 0.8% | 68 | 1015 | 414 | 0.3% |
| 29 | 5610 | 1,097 | 0.7% | 69 | 3011 | 413 | 0.3% |
| 30 | 9212 | 1,029 | 0.7% | 70 | 5011 | 411 | 0.3% |
| 31 | 7710 | 992 | 0.7% | 71 | 4617 | 410 | 0.3% |
| 32 | 7315 | 976 | 0.7% | 72 | 2411 | 409 | 0.3% |
| 33 | 2510 | 909 | 0.6% | 73 | 2611 | 406 | 0.3% |
| 34 | 6010 | 904 | 0.6% | 74 | 4511 | 405 | 0.3% |
| 35 | 7612 | 895 | 0.6% | 75 | 8310 | 405 | 0.3% |
| 36 | 5019 | 883 | 0.6% | 76 | 9111 | 404 | 0.3% |
| 37 | 7810 | 876 | 0.6% | 77 | 4217 | 402 | 0.3% |
| 38 | 7611 | 849 | 0.6% | 78 | 9012 | 397 | 0.3% |
| 39 | 3116 | 814 | 0.5% | 79 | 4214 | 394 | 0.3% |
| 40 | 2517 | 789 | 0.5% | 80 | 2410 | 385 | 0.3% |

The top 80 families hold 75.7% of the contracts. Medicines (segment 51) are absent: the largest
family, `5110`, has 159 contracts, so hospitals buy them mostly outside these methods.

**Conclusion:** with direct contracting excluded, no family dominates (the largest is 5.7%), so the
48 categories in `apps/api/src/categories/categories.json` cover 75 of the top 80 families (74.3%
of all contracts; 82.7% counting every family they list), leaving out `8013` real estate, `9413`, `9210`, `8310`
utilities and `9111`, each ≤ 0.3%.

`distribucion-medicamentos` has almost no competitive contracts in the UNSPSC families, so its keywords carry the matching.

## 6. First real sync (2026-11-16)

Run with `pnpm sync` (no app token) against the restored dataset.

| Run | Fetched | Stored | Closed | Embedded | Time |
|---|---|---|---|---|---|
| 1st, old filter | 4,135 | 4,135 | 0 | 4,135 | 11 s sync + about 20 min embedding on CPU |
| 2nd, final filter | 4,016 | 4,016 | **119** | 0 | 13 s |

- The second run closed exactly the 119 processes the new filter excludes, re-embedded nothing, and
  did not trip the truncation guard. One page of 1,000 biddable rows took 5.6 s.
- **Duplicates:** 4,016 open rows hold **3,401 distinct notices** (`content_key`), so 15% of rows repeat a
  notice under another process id. Retrieval collapses them at query time (Part 2 `fuse`); the sync
  keeps every id.

**Biddable contracting methods.** Open processes with a future deadline by method, and the owner's
decision of 2026-11-16 (excluded methods marked ✗):

| Processes | Method |
|---|---|
| 1,284 | Selección Abreviada de Menor Cuantía |
| 976 | Mínima cuantía |
| 751 | Selección abreviada subasta inversa |
| 334 | Licitación pública |
| 323 | ✗ Solicitud de información a los Proveedores |
| 242 | Concurso de méritos abierto |
| 228 | Licitación pública Obra Publica |
| 178 | Contratación régimen especial (con ofertas) |
| 106 | ✗ Contratación Directa (con ofertas): often only invited suppliers |
| 21 | Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes |
| 9 | ✗ Enajenación de bienes con subasta: the State sells assets |
| 4 | ✗ Enajenación de bienes con sobre cerrado |
| 2 | Licitación Pública Acuerdo Marco de Precios |

Plain `Contratación directa` had no open rows with a future deadline; it stays excluded.

## Open items

- `is_open` means "listed as biddable at the last successful sync", so a process stays open for up
  to a day after its deadline passes. Queries that must be exact also filter on
  `offer_deadline > now()`.
