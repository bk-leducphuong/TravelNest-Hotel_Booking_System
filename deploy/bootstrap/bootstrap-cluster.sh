#!/usr/bin/env bash
#
# Install Argo CD, hand over the age key and apply the root Application.
#
# This is step 2 of the bootstrap, run from the operator machine after
# bootstrap-host.sh reported the host ready. It is idempotent: re-running it
# re-applies the same chart/Secret/Application, and it refuses to adopt a
# cluster that already has a travelnest-root Application unless ADOPT=1.
#
# Prerequisites:
#   - SSH access as SSH_USER to HOST (the deploy user)
#   - k3s and Helm already installed by cloud-init
#   - the age key available locally (see deploy/scripts/secrets/push-sops-age.sh)
#
# Usage (environment variables):
#   make bootstrap-cluster HOST=travelnest-test
#
#   HOST          server name or IP            (required)
#   SSH_USER      remote user                  (deploy)
#   REF           git ref to render from       (master)
#   REPO_SLUG     owner/repo                   (derived from origin)
#   TIMEOUT       seconds to wait for the root Application to sync (900)
#   SKIP_SECRETS  1 skips the sops-age handoff (0)
#   PRE_APPLY     1 pre-applies the hook ConfigMaps/Secrets (0 skips)
#   ADOPT         1 allows an existing travelnest-root (0)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=../versions.env
source "$ROOT/deploy/versions.env"

HOST="${HOST:-}"
SSH_USER="${SSH_USER:-deploy}"
REF="${REF:-master}"
REPO_SLUG="${REPO_SLUG:-}"
TIMEOUT="${TIMEOUT:-900}"
SKIP_SECRETS="${SKIP_SECRETS:-0}"
PRE_APPLY="${PRE_APPLY:-1}"
ADOPT="${ADOPT:-0}"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage_from_header "${BASH_SOURCE[0]}"
  exit 0
fi

require_cmd ssh
require_env HOST
[[ -n "$REPO_SLUG" ]] || REPO_SLUG="$(repo_slug)"
target="$(ssh_target "$SSH_USER" "$HOST")"
remote_dir=/tmp/travelnest-bootstrap

# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------
log "checking $target"
ssh_run "$target" true || die "cannot SSH to $target (BatchMode; is the key loaded?)"
ssh_run "$target" "sudo k3s kubectl get nodes --no-headers" | grep -q ' Ready ' ||
  die "the k3s node is not Ready yet; wait for cloud-init and retry"
ssh_run "$target" "command -v helm" >/dev/null ||
  die "helm is not installed on the host; re-run the cloud-init bootstrap"

if ssh_run "$target" "sudo kubectl -n argocd get application travelnest-root" >/dev/null 2>&1; then
  if [[ "$ADOPT" != "1" ]]; then
    die "travelnest-root already exists on $HOST; re-run with ADOPT=1 to re-apply, or remove it deliberately"
  fi
  warn "travelnest-root exists; ADOPT=1 so it will be re-applied"
fi

# ---------------------------------------------------------------------------
# Fetch the manifests at REF (the host still needs no Git checkout)
# ---------------------------------------------------------------------------
url="https://codeload.github.com/${REPO_SLUG}/tar.gz/${REF}"
log "fetching ${REPO_SLUG}@${REF} to $remote_dir"
ssh_run "$target" "sudo rm -rf $remote_dir && sudo mkdir -p $remote_dir"
curl -fsSL "$url" | ssh_run "$target" "sudo tar -xz -C $remote_dir --strip-components=1"
ssh_run "$target" "sudo test -f $remote_dir/deploy/k8s/bootstrap/argocd/root-application.yaml" ||
  die "downloaded tree is missing the root Application; check REF=$REF"

# ---------------------------------------------------------------------------
# Argo CD (KSOPS is baked into the values file)
# ---------------------------------------------------------------------------
log "installing Argo CD ${ARGOCD_CHART_VERSION}"
ssh_run "$target" "sudo helm repo add argo https://argoproj.github.io/argo-helm --force-update" >/dev/null
ssh_run "$target" "sudo helm upgrade --install argocd argo/argo-cd -n argocd --create-namespace \
  --version $ARGOCD_CHART_VERSION \
  -f $remote_dir/deploy/helm/platform/argo-cd/values-prod-k3s.yaml \
  --wait --timeout 10m"

# ---------------------------------------------------------------------------
# sops-age Secret (stdin only; no key material on disk)
# ---------------------------------------------------------------------------
if [[ "$SKIP_SECRETS" == "1" ]]; then
  warn "SKIP_SECRETS=1: not creating the sops-age Secret; Argo CD cannot decrypt secrets"
else
  log "handing over the age key"
  HOST="$HOST" SSH_USER="$SSH_USER" "$ROOT/deploy/scripts/secrets/push-sops-age.sh"
fi

# The API migration and the Keycloak db-init Job are PreSync hooks: they run
# before their Application creates the ConfigMaps/Secrets they mount. Create
# those objects first or the first sync can never progress.
if [[ "$PRE_APPLY" == "1" ]]; then
  log "pre-applying the objects the PreSync hooks need"
  HOST="$HOST" SSH_USER="$SSH_USER" "$ROOT/deploy/scripts/secrets/preapply-prod-secrets.sh"
else
  warn "PRE_APPLY=0: the first sync may block on the PreSync hooks"
fi

# ---------------------------------------------------------------------------
# Root Application
# ---------------------------------------------------------------------------
log "applying the root Application"
ssh_run "$target" "sudo kubectl apply -n argocd -f $remote_dir/deploy/k8s/bootstrap/argocd/root-application.yaml"

log "waiting for travelnest-root to sync (timeout ${TIMEOUT}s)"
deadline=$((SECONDS + TIMEOUT))
synced=0
while (( SECONDS < deadline )); do
  status="$(ssh_run "$target" \
    "sudo kubectl -n argocd get application travelnest-root -o jsonpath='{.status.sync.status}'" \
    2>/dev/null || true)"
  if [[ "$status" == "Synced" ]]; then
    synced=1
    break
  fi
  sleep 10
done

ssh_run "$target" "sudo kubectl -n argocd get applications \
  -o custom-columns='NAME:.metadata.name,SYNC:.status.sync.status,HEALTH:.status.health.status'" || true

if (( !synced )); then
  warn "travelnest-root did not report Synced within ${TIMEOUT}s"
  warn "inspect: ssh $target 'sudo kubectl -n argocd get applications'"
  exit 1
fi

log "cluster bootstrap complete"
cat <<EOF

Next steps:
  - watch convergence: ssh $target 'sudo kubectl -n argocd get applications -w'
  - run the edge installers only if the tunnel is still host-based. Copy the
    whole deploy/ tree so the scripts can source deploy/versions.env:
      scp -r deploy $HOST:/tmp/
      ssh $target 'sudo /tmp/deploy/hetzner/cloudflared/install-cloudflared.sh'
      ssh $target 'sudo /tmp/deploy/hetzner/db-access/install-db-portforwards.sh'

EOF
