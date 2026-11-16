#!/usr/bin/env bash
# How long after a process is published do its documents show up in the documents dataset?
# Joins on id_del_portafolio (see 01-docs-join.sh). fecha_carga only has day precision
# (midnight UTC, shown as 19:00 Bogota the day before), so delays are whole days.
# Same SAMPLE_WHERE / DOCS overrides as 01-docs-join.sh.
set -euo pipefail
cd "$(dirname "$0")"; . ./common.sh
DOCS=${DOCS:-dmgg-8hin}

sample=$(soda "$PROCESSES" --data-urlencode "\$select=id_del_portafolio,fecha_de_publicacion_del" \
  --data-urlencode "\$where=${SAMPLE_WHERE:-$BIDDABLE}" --data-urlencode "\$order=id_del_proceso" --data-urlencode "\$limit=20")
[ "$(jq length <<<"$sample")" -gt 0 ] || { echo "no processes match the filter"; exit 1; }
ids=$(jq -c '[.[].id_del_portafolio // empty]' <<<"$sample")
docs=$(soda "$DOCS" --data-urlencode "\$select=proceso,min(fecha_carga) as first_doc" \
  --data-urlencode "\$where=proceso in ($(in_list "$ids"))" --data-urlencode "\$group=proceso")

jq -n --argjson p "$sample" --argjson d "$docs" '
  def day: .[:19] + "Z" | fromdate / 86400 | floor;
  ($d | map({(.proceso): .first_doc}) | add // {}) as $first
  | [ $p[] | select($first[.id_del_portafolio])
      | (($first[.id_del_portafolio][:19] + "Z" | fromdate + 18000) / 86400 | floor) - (.fecha_de_publicacion_del | day) ] | sort
  | { processes: ($p | length), with_documents: length, without_documents: (($p | length) - length),
      delays_days: ., median_days: (if length > 0 then .[length / 2 | floor] else null end) }'
