#!/usr/bin/env bash
# How complete is the category code in the contracts dataset? Contracts signed since
# 2025-01-01 in three departments: fill rate and the 40 most common codes.
set -euo pipefail
cd "$(dirname "$0")"; . ./common.sh
CONTRACTS='jbjy-vk9h'
WHERE="fecha_de_firma >= '2025-01-01T00:00:00' AND departamento in ('Distrito Capital de Bogotá','Antioquia','Boyacá')"

soda "$CONTRACTS" --data-urlencode "\$where=$WHERE" \
  --data-urlencode "\$select=count(*) as total, sum(case(codigo_de_categoria_principal is null or codigo_de_categoria_principal='' or codigo_de_categoria_principal='UNSPECIFIED', 1, true, 0)) as unfilled" \
  | jq -r '.[0] | "total=\(.total) unfilled=\(.unfilled) fill_rate=\(100 - (.unfilled | tonumber) * 100 / (.total | tonumber) | . * 10 | round / 10)%"'
echo "top 40 codes:"
soda "$CONTRACTS" --data-urlencode "\$where=$WHERE" --data-urlencode "\$select=codigo_de_categoria_principal as code, count(*) as n" \
  --data-urlencode "\$group=codigo_de_categoria_principal" --data-urlencode "\$order=n DESC" --data-urlencode "\$limit=40" \
  | jq -r '.[] | "\(.code)\t\(.n)"'
