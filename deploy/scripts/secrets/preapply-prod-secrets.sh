#!/usr/bin/env bash
#
# Pre-apply the ConfigMaps and Secrets that the PreSync hooks need.
#
# The API migration and the Keycloak db-init Job are Argo CD PreSync hooks, so
# they run before their own Application creates `api-config`, `api-secret`,
# `keycloak-config`, `keycloak-secret` or `mysql-secret`. On a blank cluster
# the hook pod then waits forever and the sync never reaches the resources.
#
# This script closes that gap without kustomize or ksops: the prod secrets are
# already rendered in the committed secret.enc.yaml files, so `sops` can decrypt
# them directly and the result is applied over SSH. Values travel on stdin and
# are never printed.
#
# It is idempotent: ConfigMaps are applied from the committed plain YAML, the
# Secrets from their decrypted form, and Argo CD adopts the same objects on the
# first sync.
#
# Env:
#   HOST       server name or IP              (required)
#   SSH_USER   remote user                    (deploy)
#   KEY_FILE   age identity file              (KEY_FILE, else SOPS_AGE_KEY_FILE,
#                                              else deploy/k8s/.age/keys.txt)
#   DRY_RUN    1 lists the resources only     (0)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

# shellcheck source=../../bootstrap/lib.sh
source "$ROOT/deploy/bootstrap/lib.sh"

HOST="${HOST:-}"
SSH_USER="${SSH_USER:-deploy}"
KEY_FILE="${KEY_FILE:-${SOPS_AGE_KEY_FILE:-$ROOT/deploy/k8s/.age/keys.txt}}"
DRY_RUN="${DRY_RUN:-0}"
NAMESPACE="${NAMESPACE:-travelnest}"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage_from_header "${BASH_SOURCE[0]}"
  exit 0
fi

require_cmd ssh
require_cmd sops
require_env HOST
[[ -f "$KEY_FILE" ]] || die "age key not found: $KEY_FILE"

target="$(ssh_target "$SSH_USER" "$HOST")"

# Plain YAML (no decryption needed).
config_maps=(
  "apps/api/overlays/prod/configmap.yaml:api-config"
  "infra/keycloak/base/configmap.yaml:keycloak-config"
)

# Rendered + encrypted Secrets; decrypt with sops and apply on stdin.
secrets=(
  "apps/api/overlays/prod/secret.enc.yaml:api-secret"
  "infra/keycloak/overlays/prod/secret.enc.yaml:keycloak-secret"
  "infra/mysql/overlays/prod/secret.enc.yaml:mysql-secret"
)

if [[ "$DRY_RUN" == "1" ]]; then
  log "dry run: would apply to $target in namespace $NAMESPACE:"
  for item in "${config_maps[@]}"; do printf '    ConfigMap %s (%s)\n' "${item#*:}" "${item%%:*}"; done
  for item in "${secrets[@]}"; do printf '    Secret    %s (%s)\n' "${item#*:}" "${item%%:*}"; done
  exit 0
fi

ssh_run "$target" true || die "cannot SSH to $target (BatchMode; is the key loaded?)"
ssh_run "$target" "command -v kubectl" >/dev/null || die "kubectl not found on $HOST"

log "ensuring namespace $NAMESPACE"
ssh_run "$target" "sudo kubectl create namespace $NAMESPACE --dry-run=client -o yaml | sudo kubectl apply -f -" >/dev/null

for item in "${config_maps[@]}"; do
  file="${item%%:*}"
  name="${item#*:}"
  [[ -f "$ROOT/deploy/k8s/$file" ]] || die "missing $file"
  log "applying ConfigMap $name (from $file)"
  ssh_run "$target" "sudo kubectl apply -n $NAMESPACE -f -" < "$ROOT/deploy/k8s/$file"
done

for item in "${secrets[@]}"; do
  file="${item%%:*}"
  name="${item#*:}"
  [[ -f "$ROOT/deploy/k8s/$file" ]] || die "missing $file"
  log "applying Secret $name (decrypted from $file)"
  SOPS_AGE_KEY_FILE="$KEY_FILE" sops --decrypt --input-type yaml --output-type yaml \
    "$ROOT/deploy/k8s/$file" |
    ssh_run "$target" "sudo kubectl apply -n $NAMESPACE -f -"
done

log "pre-applied objects:"
ssh_run "$target" "sudo kubectl -n $NAMESPACE get configmap api-config keycloak-config \
  -o name; sudo kubectl -n $NAMESPACE get secret api-secret keycloak-secret mysql-secret -o name"
