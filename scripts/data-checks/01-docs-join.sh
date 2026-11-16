#!/usr/bin/env bash
# Which process field joins to the documents dataset, and for how many of 20 processes?
# Defaults: biddable processes against the 2026 documents dataset. To test older rows:
#   SAMPLE_WHERE="fecha_de_publicacion_del >= '2024-03-01T00:00:00' AND modalidad_de_contratacion != 'Contratación directa'" \
#   DOCS=nbae-kzan ./01-docs-join.sh
set -euo pipefail
cd "$(dirname "$0")"; . ./common.sh
DOCS=${DOCS:-dmgg-8hin}

sample=$(soda "$PROCESSES" --data-urlencode "\$select=id_del_proceso,id_del_portafolio,urlproceso" \
  --data-urlencode "\$where=${SAMPLE_WHERE:-$BIDDABLE}" --data-urlencode "\$order=id_del_proceso" --data-urlencode "\$limit=20")
n=$(jq length <<<"$sample")
echo "sample: $n processes, documents dataset: $DOCS"
[ "$n" -gt 0 ] || { echo "no processes match the filter; nothing to join"; exit 1; }

for field in id_del_proceso id_del_portafolio noticeUID; do
  if [ "$field" = noticeUID ]; then
    ids=$(jq -c '[.[] | (.urlproceso.url // "") | capture("noticeUID=(?<uid>[^&]+)") | .uid]' <<<"$sample")
  else
    ids=$(jq -c --arg f "$field" '[.[] | .[$f] // empty]' <<<"$sample")
  fi
  have=$(jq length <<<"$ids")
  matched=0
  if [ "$have" -gt 0 ]; then
    matched=$(soda "$DOCS" --data-urlencode "\$select=proceso" --data-urlencode "\$where=proceso in ($(in_list "$ids"))" \
      --data-urlencode "\$group=proceso" | jq length)
  fi
  echo "$field: $matched/$n processes have documents ($have had a value)"
done
