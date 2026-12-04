#!/usr/bin/env bash
#
# Create the `cloudflared-credentials` Secret from the existing host tunnel
# credentials file.
#
# The in-cluster tunnel reuses the locally-managed tunnel, so it needs the same
# credentials JSON that cloudflared already uses on the VPS. The file never
# leaves the host: `kubectl create secret --from-file` runs there under sudo and
# the result is applied in the same remote pipeline.
#
# Unlike the application secrets this one is not sealed in Git, for the same
# reason as sops-age: it is a cluster bootstrap credential. Losing the host file
# means re-issuing the tunnel credentials in Cloudflare.
#
# Env:
#   HOST         server name or IP                    (required)
#   SSH_USER     remote user                          (deploy)
#   TUNNEL_ID    tunnel whose credentials to copy     (f3cf83fa-...)
#   SOURCE_FILE  host path of the credentials JSON    (/etc/cloudflared/<id>.json)
#   NAMESPACE    target namespace                     (travelnest)
#   DRY_RUN      1 checks only                        (0)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

# shellcheck source=../../bootstrap/lib.sh
source "$ROOT/deploy/bootstrap/lib.sh"

HOST="${HOST:-}"
SSH_USER="${SSH_USER:-deploy}"
TUNNEL_ID="${TUNNEL_ID:-f3cf83fa-a17c-4e1e-ae43-8c2774b0def8}"
SOURCE_FILE="${SOURCE_FILE:-/etc/cloudflared/${TUNNEL_ID}.json}"
NAMESPACE="${NAMESPACE:-travelnest}"
DRY_RUN="${DRY_RUN:-0}"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage_from_header "${BASH_SOURCE[0]}"
  exit 0
fi

require_cmd ssh
require_env HOST

target="$(ssh_target "$SSH_USER" "$HOST")"

ssh_run "$target" true || die "cannot SSH to $target (BatchMode; is the key loaded?)"
ssh_run "$target" "sudo test -f $SOURCE_FILE" ||
  die "missing $SOURCE_FILE on $HOST (run the host cloudflared installer first)"
ssh_run "$target" "sudo kubectl -n $NAMESPACE get namespace $NAMESPACE" >/dev/null 2>&1 ||
  die "namespace $NAMESPACE not found; is the stack deployed?"

if [[ "$DRY_RUN" == "1" ]]; then
  log "dry run: would create Secret cloudflared-credentials in $NAMESPACE from $SOURCE_FILE on $target"
  exit 0
fi

log "creating Secret cloudflared-credentials in $NAMESPACE from $SOURCE_FILE"
ssh_run "$target" "sudo kubectl -n $NAMESPACE create secret generic cloudflared-credentials \
  --from-file=credentials.json=$SOURCE_FILE --dry-run=client -o yaml | sudo kubectl apply -f -"

created="$(ssh_run "$target" \
  "sudo kubectl -n $NAMESPACE get secret cloudflared-credentials -o jsonpath='{.metadata.creationTimestamp}'")"
log "Secret present (created ${created:-unknown}); cloudflared pods will roll via reloader"
