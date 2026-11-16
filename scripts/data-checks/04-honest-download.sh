#!/usr/bin/env bash
# Does SECOP serve a document to a client that identifies itself honestly?
# Downloads the newest document listed in the 2026 documents dataset, once.
set -euo pipefail
cd "$(dirname "$0")"; . ./common.sh

url=$(soda dmgg-8hin --data-urlencode "\$select=url_descarga_documento,tamanno_archivo" \
  --data-urlencode "\$where=extensi_n='pdf'" --data-urlencode "\$limit=1" | jq -r '.[0].url_descarga_documento.url')
echo "GET $url"
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
curl -sS --max-time 60 -A "$UA" -o "$tmp" -w 'status=%{http_code} bytes=%{size_download} type=%{content_type}\n' "$url"
echo "first bytes: $(head -c 8 "$tmp" | tr -d '\0')"
