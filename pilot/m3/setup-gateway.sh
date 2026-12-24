#!/usr/bin/env bash
# Writes a fresh synthetic world, Hub database and two Toolport registries:
#   /tmp/m3gw        operator gateway (port 8765): all tools
#   /tmp/m3gw-check  checker gateway (port 8766): read-only tools via toolScope
# Two instances because Toolport's shared HTTP router intersects every profile's toolScope,
# so a read-only allowlist for one HTTP client would restrict all of them.
set -euo pipefail
PILOT="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$PILOT/../.." && pwd)"
export M3_WORLD=/tmp/m3world
rm -rf "$M3_WORLD" /tmp/m3gw /tmp/m3gw-check
install -d -m700 /tmp/m3gw /tmp/m3gw-check
node "$PILOT/seed.mjs"
for who in operator checker; do openssl rand -hex 24 > "$M3_WORLD/$who.token"; done
hash() { printf %s "$(cat "$M3_WORLD/$1.token")" | sha256sum | cut -d' ' -f1; }

stdio() { # id script [extra args...]
  local id=$1; shift
  jq -n --arg id "$id" --arg world "$M3_WORLD" --argjson args "$(printf '%s\n' "$@" | jq -R . | jq -s .)" \
    '{id:$id,name:$id,transport:"stdio",command:"node",
    args:$args,env:[{key:"M3_WORLD",value:$world,secret:false}],enabled:true,source:"manual"}'
}
SERVERS=$(jq -n \
  --argjson bank "$(stdio bank "$PILOT/mocks/bank.mjs")" \
  --argjson acc "$(stdio accounting "$PILOT/mocks/accounting.mjs")" \
  --argjson docs "$(stdio docs "$PILOT/mocks/docs.mjs")" \
  --argjson hub "$(stdio hub "$REPO/dist/cli.js" serve --db "$M3_WORLD/hub.sqlite")" '[$bank,$acc,$docs,$hub]')

registry() { # who profile-json
  jq -n --argjson servers "$SERVERS" --argjson profile "$2" --arg who "$1" --arg h "$(hash "$1")" '{
    version: 3, safetyLevel: "off", servers: $servers,
    profiles: [$profile + {id:$who, name:$who, enabledServerIds:["bank","accounting","docs","hub"]}],
    httpClients: [{id:$who, label:$who, tokenSha256:$h, profile:$who}] }'
}
registry operator '{}' > /tmp/m3gw/registry.json
registry checker '{"toolScope":{"bank":["get_payment","list_payments","get_statement"],
  "accounting":["get_invoice","list_invoices"]}}' > /tmp/m3gw-check/registry.json
