#!/usr/bin/env bash
#
# Create/update the `sops-age` Secret in the cluster from the operator's age
# private key, over SSH, without ever writing the key to the VPS disk.
#
# The key travels on stdin: ssh -> `kubectl create secret --from-file=/dev/stdin`
# -> `kubectl apply -f -` inside a single remote pipeline. Nothing is echoed and
# no temporary file is created on the host.
#
# The key is taken from, in order:
#   1. KEY_FILE if set
#   2. SOPS_AGE_KEY_FILE if set
#   3. deploy/k8s/.age/keys.txt
#
# Examples:
#   make secrets-push HOST=travelnest-test
#   KEY_FILE=<(op read op://Private/travelnest-age/keys.txt) ./push-sops-age.sh
#
# If the key's public recipient does not match .sops.yaml, the script refuses to
# run unless ROTATE=1, so a stale or wrong key cannot silently replace the one
# that decrypts the committed secrets.
#
# Env:
#   HOST        server name or IP            (required)
#   SSH_USER    remote user                  (deploy)
#   KEY_FILE    age identity file            (see order above)
#   ROTATE      1 allows a recipient change  (0)
#   DRY_RUN     1 checks everything, uploads nothing (0)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

# shellcheck source=../../bootstrap/lib.sh
source "$ROOT/deploy/bootstrap/lib.sh"

HOST="${HOST:-}"
SSH_USER="${SSH_USER:-deploy}"
KEY_FILE="${KEY_FILE:-${SOPS_AGE_KEY_FILE:-$ROOT/deploy/k8s/.age/keys.txt}}"
ROTATE="${ROTATE:-0}"
DRY_RUN="${DRY_RUN:-0}"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 0
fi

require_cmd ssh
require_cmd age-keygen
require_env HOST

[[ -f "$KEY_FILE" ]] || die "age key not found: $KEY_FILE (set KEY_FILE or SOPS_AGE_KEY_FILE)"

target="$(ssh_target "$SSH_USER" "$HOST")"
recipient="$(age-keygen -y "$KEY_FILE")"

expected="$(grep -oE 'age1[0-9a-z]+' "$ROOT/.sops.yaml" 2>/dev/null | head -1 || true)"
if [[ -n "$expected" && "$expected" != "$recipient" ]]; then
  if [[ "$ROTATE" != "1" ]]; then
    die "key recipient $recipient does not match .sops.yaml ($expected); re-run with ROTATE=1 only after re-sealing every secret"
  fi
  warn "recipient mismatch accepted because ROTATE=1; every secret.enc.yaml must be re-sealed"
fi

ssh_run "$target" true || die "cannot SSH to $target (BatchMode; is the key loaded?)"
ssh_run "$target" "sudo kubectl -n argocd get namespace argocd" >/dev/null 2>&1 ||
  die "namespace argocd not found on $HOST; install Argo CD first (bootstrap-cluster.sh does that)"

if [[ "$DRY_RUN" == "1" ]]; then
  log "dry run: would install recipient $recipient into Secret sops-age on $target"
  exit 0
fi

log "installing Secret sops-age on $target (recipient $recipient)"
ssh_run "$target" "sudo kubectl -n argocd create secret generic sops-age \
  --from-file=keys.txt=/dev/stdin --dry-run=client -o yaml | sudo kubectl apply -f -" < "$KEY_FILE"

created="$(ssh_run "$target" \
  "sudo kubectl -n argocd get secret sops-age -o jsonpath='{.metadata.creationTimestamp}'")"
log "sops-age Secret present (created ${created:-unknown})"
