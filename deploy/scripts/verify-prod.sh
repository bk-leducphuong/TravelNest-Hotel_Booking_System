#!/usr/bin/env bash
#
# Verify a deployed TravelNest environment end to end.
#
# Read-only: every cluster check is a `get` or `rollout status`, and the HTTP
# checks are unauthenticated GETs against the public hostnames. Nothing is
# created, patched, scaled or deleted.
#
# Checks:
#   - every node Ready, every PVC Bound
#   - rollouts complete for the app Deployments and the data StatefulSets
#   - Argo CD Applications Synced + Healthy (count checked when EXPECTED_APPS is set)
#   - the sops-age Secret exists
#   - the mysql-backup CronJob has a successful run
#   - public HTTP endpoints respond (frontend, API health/readiness, admin,
#     superadmin, Keycloak realm discovery, Argo CD, media domain)
#   - Grafana Cloud is reachable (skipped when gcx is absent)
#   - the local age key still decrypts a prod secret (skipped without a key)
#
# Env:
#   HOST           server name or IP                 (required)
#   SSH_USER       remote user                       (deploy)
#   EXPECTED_APPS  enforce the Application count      (unset = only report it)
#   SKIP_HTTP      1 skips the public HTTP checks     (0)
#   SKIP_METRICS   1 skips the Grafana check          (0)
#   SKIP_SOPS      1 skips the local decrypt check    (0)
#   HTTP_TIMEOUT   seconds per request                (15)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

# shellcheck source=../bootstrap/lib.sh
source "$ROOT/deploy/bootstrap/lib.sh"

HOST="${HOST:-}"
SSH_USER="${SSH_USER:-deploy}"
NAMESPACE="${NAMESPACE:-travelnest}"
ARGOCD_NS="${ARGOCD_NS:-argocd}"
EXPECTED_APPS="${EXPECTED_APPS:-}"
SKIP_HTTP="${SKIP_HTTP:-0}"
SKIP_METRICS="${SKIP_METRICS:-0}"
SKIP_SOPS="${SKIP_SOPS:-0}"
HTTP_TIMEOUT="${HTTP_TIMEOUT:-15}"
KEY_FILE="${KEY_FILE:-${SOPS_AGE_KEY_FILE:-$ROOT/deploy/k8s/.age/keys.txt}}"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage_from_header "${BASH_SOURCE[0]}"
  exit 0
fi

require_cmd ssh
require_env HOST
if [[ "$SKIP_HTTP" != "1" ]]; then
  require_cmd curl
fi

target="$(ssh_target "$SSH_USER" "$HOST")"
PASS=0
FAIL=0
SKIPPED=0

pass() { printf '\033[1;32mPASS\033[0m %s\n' "$*"; PASS=$((PASS + 1)); }
fail() { printf '\033[1;31mFAIL\033[0m %s\n' "$*" >&2; FAIL=$((FAIL + 1)); }
skip() { printf '\033[1;33mSKIP\033[0m %s\n' "$*"; SKIPPED=$((SKIPPED + 1)); }

ssh_run "$target" true || die "cannot SSH to $target (BatchMode; is the key loaded?)"
ssh_run "$target" "command -v kubectl" >/dev/null || die "kubectl not found on $HOST"

# ---------------------------------------------------------------------------
# Cluster state
# ---------------------------------------------------------------------------
log "checking $target"

nodes="$(ssh_run "$target" "sudo kubectl get nodes --no-headers" || true)"
if [[ -z "$nodes" ]]; then
  fail "no nodes returned by kubectl"
elif grep -vq ' Ready ' <<<"$nodes"; then
  fail "not every node is Ready:"$'\n'"$nodes"
else
  pass "nodes Ready ($(wc -l <<<"$nodes" | tr -d ' '))"
fi

pvc="$(ssh_run "$target" "sudo kubectl -n $NAMESPACE get pvc --no-headers" || true)"
if [[ -z "$pvc" ]]; then
  skip "no PVCs in $NAMESPACE"
else
  not_bound="$(awk '$2 != "Bound"' <<<"$pvc")"
  if [[ -n "$not_bound" ]]; then
    fail "PVCs not Bound:"$'\n'"$not_bound"
  else
    pass "all PVCs Bound ($(wc -l <<<"$pvc" | tr -d ' '))"
  fi
fi

# Must stay on one line: it is embedded in a remote `for` loop.
rollouts="deploy/api deploy/worker deploy/media deploy/analytics deploy/frontend deploy/admin-client deploy/superadmin-client deploy/keycloak deploy/cloudflared statefulset/mysql statefulset/redis statefulset/nats"

not_ready="$(ssh_run "$target" "for r in $rollouts; do
  sudo kubectl -n $NAMESPACE rollout status \"\$r\" --timeout=60s >/dev/null 2>&1 || echo \"\$r\"
done" || true)"
if [[ -n "$not_ready" ]]; then
  fail "not rolled out:"$'\n'"$not_ready"
else
  pass "all Deployments and StatefulSets rolled out"
fi

apps="$(ssh_run "$target" "sudo kubectl -n $ARGOCD_NS get applications \
  -o jsonpath='{range .items[*]}{.metadata.name}|{.status.sync.status}|{.status.health.status}{\"\\n\"}{end}'" || true)"
if [[ -z "$apps" ]]; then
  fail "no Argo CD Applications returned"
else
  app_count="$(wc -l <<<"$apps" | tr -d ' ')"
  unhealthy="$(awk -F'|' '$2 != "Synced" || ($3 != "Healthy" && $3 != "")' <<<"$apps")"
  if [[ -n "$unhealthy" ]]; then
    fail "Applications not Synced/Healthy:"$'\n'"$unhealthy"
  else
    pass "Applications Synced and Healthy ($app_count)"
  fi
  if [[ -n "$EXPECTED_APPS" && "$app_count" != "$EXPECTED_APPS" ]]; then
    fail "expected $EXPECTED_APPS Applications, found $app_count"
  fi
fi

if ssh_run "$target" "sudo kubectl -n $ARGOCD_NS get secret sops-age" >/dev/null 2>&1; then
  pass "sops-age Secret present"
else
  fail "sops-age Secret missing in $ARGOCD_NS"
fi

last_backup="$(ssh_run "$target" \
  "sudo kubectl -n $NAMESPACE get cronjob mysql-backup -o jsonpath='{.status.lastSuccessfulTime}'" \
  2>/dev/null || true)"
if [[ -n "$last_backup" ]]; then
  pass "mysql-backup last succeeded at $last_backup"
else
  fail "mysql-backup has no successful run"
fi

# ---------------------------------------------------------------------------
# Public endpoints
# ---------------------------------------------------------------------------
http_check() {
  local label="$1" url="$2" pattern="$3"
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time "$HTTP_TIMEOUT" "$url" 2>/dev/null || true)"
  code="${code:-000}"
  if [[ "$code" =~ $pattern ]]; then
    pass "$label ($url -> $code)"
  else
    fail "$label ($url -> $code, expected /$pattern/)"
  fi
}

if [[ "$SKIP_HTTP" == "1" ]]; then
  skip "HTTP checks disabled (SKIP_HTTP=1)"
else
  http_check "frontend" "https://trestay.com/" '^(2|3)'
  http_check "api health" "https://api.trestay.com/health" '^200$'
  http_check "api readiness" "https://api.trestay.com/health/ready" '^200$'
  http_check "admin" "https://admin.trestay.com/" '^(2|3)'
  http_check "superadmin" "https://superadmin.trestay.com/" '^(2|3)'
  http_check "argocd" "https://argocd.trestay.com/" '^(2|3)'
  http_check "media domain" "https://media.trestay.com/" '^[1-4]'

  realm="$(curl -sS --max-time "$HTTP_TIMEOUT" \
    https://keycloak.trestay.com/realms/travelnest/.well-known/openid-configuration 2>/dev/null || true)"
  if [[ "$realm" == *'"issuer"'* ]]; then
    pass "keycloak realm travelnest discovery"
  else
    fail "keycloak realm travelnest discovery returned no issuer"
  fi
fi

# ---------------------------------------------------------------------------
# Optional: Grafana Cloud and the local age key
# ---------------------------------------------------------------------------
if [[ "$SKIP_METRICS" == "1" ]]; then
  skip "Grafana check disabled (SKIP_METRICS=1)"
elif ! command -v gcx >/dev/null 2>&1; then
  skip "gcx not installed; skipping Grafana check"
else
  if metrics="$(gcx metrics query 'up{cluster="travelnest-test"}' 2>/dev/null)" && [[ -n "$metrics" ]]; then
    pass "Grafana Cloud query returned data"
  else
    fail "Grafana Cloud query returned nothing (gcx metrics query)"
  fi
fi

if [[ "$SKIP_SOPS" == "1" ]]; then
  skip "SOPS check disabled (SKIP_SOPS=1)"
elif [[ ! -f "$KEY_FILE" ]]; then
  skip "age key not found at $KEY_FILE; skipping decrypt check"
elif SOPS_AGE_KEY_FILE="$KEY_FILE" sops --decrypt \
  "$ROOT/deploy/k8s/apps/api/overlays/prod/secret.enc.yaml" >/dev/null 2>&1; then
  pass "age key decrypts the prod api secret"
else
  fail "age key cannot decrypt the prod api secret"
fi

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo
printf 'summary: %d passed, %d failed, %d skipped\n' "$PASS" "$FAIL" "$SKIPPED"
(( FAIL == 0 )) || exit 1
