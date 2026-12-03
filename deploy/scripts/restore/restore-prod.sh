#!/usr/bin/env bash
#
# Restore a nightly MySQL dump from R2 into the prod database.
#
# Renders deploy/k8s/maintenance/restore/restore-job.template.yaml and applies
# it over SSH as a one-off Job. The Job refuses to replace a non-empty database
# unless ALLOW_NONEMPTY=1, snapshots the current database to
# s3://travelnest-backups/pre-restore/ before dropping it, and verifies that the
# restored database has tables.
#
# Stop the API and worker first or writes race the import. Argo CD reverts a
# plain `kubectl scale`, so pause automated sync for those two Applications:
#
#   ssh deploy@HOST 'sudo kubectl -n argocd patch application travelnest-api \
#     --type merge -p "{\"spec\":{\"syncPolicy\":{\"automated\":null}}}"'
#   ssh deploy@HOST 'sudo kubectl -n travelnest scale deploy/api deploy/worker --replicas=0'
#   ... restore ...
#   ssh deploy@HOST 'sudo kubectl -n travelnest scale deploy/api deploy/worker --replicas=1'
#   ssh deploy@HOST 'sudo kubectl -n argocd patch application travelnest-api \
#     --type merge -p "{\"spec\":{\"syncPolicy\":{\"automated\":{}}}}"'
#
# Env:
#   HOST            server name or IP                 (required)
#   DUMP            object name in travelnest-backups (required, e.g.
#                   travelnest-20261201T021500Z.sql.gz)
#   CONFIRM         must equal `travelnest`           (required)
#   SSH_USER        remote user                       (deploy)
#   ALLOW_NONEMPTY  1 allows replacing a non-empty DB (0)
#   ALLOW_WRITERS   1 skips the api/worker check      (0)
#   FORCE           1 deletes an existing restore Job (0)
#   KEEP            1 keeps the Job after success     (0)
#   TIMEOUT         seconds to wait for the Job       (3600)
#   DRY_RUN         1 prints the rendered Job         (0)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

# shellcheck source=../../bootstrap/lib.sh
source "$ROOT/deploy/bootstrap/lib.sh"
# shellcheck source=../versions.env
source "$ROOT/deploy/versions.env"

HOST="${HOST:-}"
SSH_USER="${SSH_USER:-deploy}"
DUMP="${DUMP:-}"
CONFIRM="${CONFIRM:-}"
ALLOW_NONEMPTY="${ALLOW_NONEMPTY:-0}"
ALLOW_WRITERS="${ALLOW_WRITERS:-0}"
FORCE="${FORCE:-0}"
KEEP="${KEEP:-0}"
TIMEOUT="${TIMEOUT:-3600}"
DRY_RUN="${DRY_RUN:-0}"
NAMESPACE="${NAMESPACE:-travelnest}"
TEMPLATE="$ROOT/deploy/k8s/maintenance/restore/restore-job.template.yaml"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage_from_header "${BASH_SOURCE[0]}"
  exit 0
fi

require_cmd ssh
require_env HOST
require_env DUMP

[[ "$DUMP" =~ ^([A-Za-z0-9._-]+/)?[A-Za-z0-9._-]+\.sql\.gz$ ]] ||
  die "DUMP must be an object name ending in .sql.gz (an optional one-level prefix is allowed): $DUMP"
[[ "$DUMP" != *".."* ]] || die "DUMP must not contain '..': $DUMP"
[[ "$ALLOW_NONEMPTY" == "0" || "$ALLOW_NONEMPTY" == "1" ]] ||
  die "ALLOW_NONEMPTY must be 0 or 1"
[[ "$CONFIRM" == "travelnest" ]] ||
  die "refusing to run without CONFIRM=travelnest (this replaces the prod database)"
[[ -f "$TEMPLATE" ]] || die "missing job template: $TEMPLATE"

target="$(ssh_target "$SSH_USER" "$HOST")"
pre_restore_key="$(basename "$DUMP" .sql.gz).pre-restore.$(date -u +%Y%m%dT%H%M%SZ).sql.gz"

rendered="$(mktemp)"
cleanup() {
  rm -f "$rendered"
  return 0
}
trap cleanup EXIT

sed \
  -e "s|__MYSQL_IMAGE__|${MYSQL_IMAGE}|g" \
  -e "s|__AWS_CLI_IMAGE__|${AWS_CLI_IMAGE}|g" \
  -e "s|__DUMP__|${DUMP}|g" \
  -e "s|__PRE_RESTORE_KEY__|${pre_restore_key}|g" \
  -e "s|__ALLOW_NONEMPTY__|${ALLOW_NONEMPTY}|g" \
  "$TEMPLATE" > "$rendered"

if grep -qE '__[A-Z_]+__' "$rendered"; then
  die "unresolved placeholders remain in the rendered Job"
fi

if [[ "$DRY_RUN" == "1" ]]; then
  # Logs go to stderr so stdout stays a clean YAML document.
  printf '\033[1;34m==>\033[0m dry run: rendered Job (nothing applied)\n' >&2
  cat "$rendered"
  exit 0
fi

# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------
log "checking $target"
ssh_run "$target" true || die "cannot SSH to $target (BatchMode; is the key loaded?)"
ssh_run "$target" "command -v kubectl" >/dev/null || die "kubectl not found on $HOST"

for object in configmap/mysql-config secret/mysql-secret secret/backup-secret; do
  ssh_run "$target" "sudo kubectl -n $NAMESPACE get $object" >/dev/null 2>&1 ||
    die "missing $object in namespace $NAMESPACE; is the stack deployed?"
done

replicas="$(ssh_run "$target" \
  "sudo kubectl -n $NAMESPACE get deploy api worker -o jsonpath='{.items[*].spec.replicas}'" \
  2>/dev/null || true)"
if [[ -z "$replicas" ]]; then
  warn "api/worker Deployments not found; skipping the writer check"
elif [[ "$replicas" != "0 0" ]]; then
  if [[ "$ALLOW_WRITERS" != "1" ]]; then
    die "api/worker are still running (replicas: ${replicas}). Stop them first (see --help) or set ALLOW_WRITERS=1"
  fi
  warn "api/worker still running (replicas: ${replicas}); ALLOW_WRITERS=1 so continuing"
fi

if ssh_run "$target" "sudo kubectl -n $NAMESPACE get job restore" >/dev/null 2>&1; then
  if [[ "$FORCE" == "1" ]]; then
    warn "deleting the existing restore Job (FORCE=1)"
    ssh_run "$target" "sudo kubectl -n $NAMESPACE delete job restore --ignore-not-found"
  else
    die "a restore Job already exists; inspect it, then re-run with FORCE=1"
  fi
fi

# ---------------------------------------------------------------------------
# Apply and wait
# ---------------------------------------------------------------------------
log "starting restore of $DUMP"
if [[ "$ALLOW_NONEMPTY" == "1" ]]; then
  log "pre-restore snapshot will be uploaded to s3://travelnest-backups/pre-restore/$pre_restore_key"
fi
ssh_run "$target" "sudo kubectl apply -n $NAMESPACE -f -" < "$rendered"

log "waiting for the Job (timeout ${TIMEOUT}s)"
deadline=$((SECONDS + TIMEOUT))
state=""
while (( SECONDS < deadline )); do
  succeeded="$(ssh_run "$target" \
    "sudo kubectl -n $NAMESPACE get job restore -o jsonpath='{.status.succeeded}'" 2>/dev/null || true)"
  failed="$(ssh_run "$target" \
    "sudo kubectl -n $NAMESPACE get job restore -o jsonpath='{.status.failed}'" 2>/dev/null || true)"
  if [[ "$succeeded" == "1" ]]; then
    state=complete
    break
  fi
  if [[ -n "$failed" && "$failed" != "0" ]]; then
    state=failed
    break
  fi
  sleep 10
done
[[ -n "$state" ]] || state=timeout

echo
log "job logs"
ssh_run "$target" "sudo kubectl -n $NAMESPACE logs job/restore --all-containers --prefix" || true

case "$state" in
  complete)
    if [[ "$KEEP" == "1" ]]; then
      log "restore complete; Job kept (KEEP=1)"
    else
      log "restore complete; deleting the Job"
      ssh_run "$target" "sudo kubectl -n $NAMESPACE delete job restore --ignore-not-found"
    fi
    log "start api/worker again and re-enable Argo CD automated sync (see --help)"
    ;;
  failed)
    ssh_run "$target" "sudo kubectl -n $NAMESPACE describe job restore" || true
    die "restore Job failed; it was left in place for inspection"
    ;;
  *)
    ssh_run "$target" "sudo kubectl -n $NAMESPACE describe job restore" || true
    die "restore did not finish within ${TIMEOUT}s; it was left in place for inspection"
    ;;
esac
