#!/usr/bin/env bash
# Which UNSPSC families carry the competitive contracts? Contracts signed since 2025-01-01
# under competitive contracting methods, grouped by code, rolled up to the family (V1.80111600 -> 8011).
set -euo pipefail
cd "$(dirname "$0")"; . ./common.sh
CONTRACTS='jbjy-vk9h'
METHODS='["Mínima cuantía","Selección Abreviada de Menor Cuantía","Selección abreviada subasta inversa","Concurso de méritos abierto","Licitación pública","Licitación pública Obra Publica","Contratación régimen especial (con ofertas)","Licitación Pública Acuerdo Marco de Precios","Seleccion Abreviada Menor Cuantia Sin Manifestacion Interes"]'
WHERE="fecha_de_firma >= '2025-01-01T00:00:00' AND modalidad_de_contratacion in ($(in_list "$METHODS"))"

soda "$CONTRACTS" --data-urlencode "\$where=$WHERE" --data-urlencode "\$select=codigo_de_categoria_principal as code, count(*) as n" \
  --data-urlencode "\$group=codigo_de_categoria_principal" --data-urlencode "\$limit=50000" \
  | jq -r '
    (map(.n | tonumber) | add) as $total
    | map(select(.code | test("^V1\\.[0-9]{8}$")) | {family: .code[3:7], n: (.n | tonumber)})
    | group_by(.family) | map({family: .[0].family, n: (map(.n) | add)})
    | sort_by(-.n) | .[:80]
    | "total=\($total)", (to_entries[] | "\(.key + 1)\t\(.value.family)\t\(.value.n)\t\(.value.n * 1000 / $total | round / 10)%")'
