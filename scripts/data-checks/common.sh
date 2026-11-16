# Shared settings for the data checks. Source it; do not run it.
# Requires curl and jq. SOCRATA_APP_TOKEN is optional (without it the API throttles).
UA='Postula/0.1 (+https://github.com/Seb0sti0n/postula)'
BASE='https://www.datos.gov.co/resource'
PROCESSES='p6dx-8zbt'

# soda <dataset-id> [curl args...]: one GET against a Socrata dataset.
soda() {
  local id=$1; shift
  curl -sS --fail-with-body --max-time 115 -A "$UA" \
    ${SOCRATA_APP_TOKEN:+-H "X-App-Token: $SOCRATA_APP_TOKEN"} -G "$BASE/$id.json" "$@"
}

# in_list <json array of strings>: 'a','b' for a SoQL "in (...)" clause.
in_list() { jq -r --arg q "'" 'map($q + . + $q) | join(",")' <<<"$1"; }

# Socrata timestamps are Colombian local time without a zone.
BIDDABLE="estado_de_apertura_del_proceso='Abierto' AND fecha_de_recepcion_de > '$(TZ=America/Bogota date +%Y-%m-%dT%H:%M:%S)' AND modalidad_de_contratacion not in ('Contratación directa','Contratación Directa (con ofertas)','Solicitud de información a los Proveedores','Enajenación de bienes con subasta','Enajenación de bienes con sobre cerrado')"
