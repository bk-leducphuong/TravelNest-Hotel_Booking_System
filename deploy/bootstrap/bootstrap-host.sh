#!/usr/bin/env bash
#
# Create the TravelNest VPS and let cloud-init prepare it.
#
# This is step 1 of the bootstrap. It only touches Hetzner Cloud and the new
# host: it installs k3s and Helm, creates the deploy user, swap and the
# firewall. Argo CD, the sops-age Secret and the root Application are step 2
# (bootstrap-cluster.sh) because the age key is handed over separately.
#
# Prerequisites:
#   - hcloud CLI authenticated against the TravelNest project
#   - an hcloud SSH key already registered under SSH_KEY_NAME
#   - deploy/versions.env (pins k3s and Helm)
#
# Usage (environment variables, all optional except SSH_KEY_NAME):
#   make bootstrap-host SSH_KEY_NAME=my-key
#
#   NAME             server name                (travelnest-test)
#   TYPE             server type                (cax21, ARM64)
#   IMAGE            image                      (ubuntu-24.04)
#   LOCATION         Hetzner location           (hel1)
#   SSH_KEY_NAME     existing hcloud SSH key    (required)
#   SSH_ALLOW_CIDR   CIDR allowed to reach :22   (current public IPv4 /32)
#   FIREWALL_NAME    hcloud firewall            (travelnest-ssh)
#   CLOUD_INIT_TIMEOUT  seconds to wait         (900)
#   DRY_RUN          1 prints commands only     (0)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"
# shellcheck source=../versions.env
source "$ROOT/deploy/versions.env"

NAME="${NAME:-travelnest-test}"
TYPE="${TYPE:-cax21}"
IMAGE="${IMAGE:-ubuntu-24.04}"
LOCATION="${LOCATION:-hel1}"
SSH_KEY_NAME="${SSH_KEY_NAME:-}"
SSH_ALLOW_CIDR="${SSH_ALLOW_CIDR:-}"
FIREWALL_NAME="${FIREWALL_NAME:-travelnest-ssh}"
CLOUD_INIT_TIMEOUT="${CLOUD_INIT_TIMEOUT:-900}"
DRY_RUN="${DRY_RUN:-0}"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  sed -n '2,32p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 0
fi

require_cmd hcloud
require_cmd ssh
require_env SSH_KEY_NAME

if [[ -z "$SSH_ALLOW_CIDR" ]]; then
  SSH_ALLOW_CIDR="$(curl -4 -fsS --max-time 8 https://api.ipify.org || true)"
  [[ -n "$SSH_ALLOW_CIDR" ]] ||
    die "could not detect the public IPv4; set SSH_ALLOW_CIDR (e.g. 203.0.113.7/32)"
  SSH_ALLOW_CIDR="${SSH_ALLOW_CIDR}/32"
  log "SSH_ALLOW_CIDR not set; using the current public address $SSH_ALLOW_CIDR"
fi

run() {
  if [[ "$DRY_RUN" == "1" ]]; then
    printf '+ '
    printf '%q ' "$@"
    printf '\n'
  else
    "$@"
  fi
}

# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------
if [[ "$DRY_RUN" != "1" ]]; then
  hcloud ssh-key describe "$SSH_KEY_NAME" >/dev/null 2>&1 ||
    die "hcloud SSH key '$SSH_KEY_NAME' not found (hcloud ssh-key list)"
  if hcloud server describe "$NAME" >/dev/null 2>&1; then
    die "server '$NAME' already exists; delete it or choose another NAME"
  fi
fi

# ---------------------------------------------------------------------------
# Firewall: 22 only, everything else stays closed. Public traffic arrives
# through the Cloudflare Tunnel (outbound), never through a host port.
# ---------------------------------------------------------------------------
if [[ "$DRY_RUN" != "1" ]] && hcloud firewall describe "$FIREWALL_NAME" >/dev/null 2>&1; then
  log "firewall '$FIREWALL_NAME' already exists; leaving its rules unchanged"
else
  log "creating firewall '$FIREWALL_NAME' (allow 22/tcp from $SSH_ALLOW_CIDR)"
  run hcloud firewall create --name "$FIREWALL_NAME"
  run hcloud firewall add-rule "$FIREWALL_NAME" \
    --direction in --protocol tcp --port 22 \
    --source-ips "$SSH_ALLOW_CIDR" --description "operator ssh"
fi

# ---------------------------------------------------------------------------
# Render cloud-init and create the server
# ---------------------------------------------------------------------------
rendered="$(mktemp)"
cleanup() {
  rm -f "$rendered"
  return 0
}
trap cleanup EXIT

"$SCRIPT_DIR/render-cloud-init.sh" > "$rendered"
log "creating server '$NAME' ($TYPE, $IMAGE, $LOCATION) with pinned k3s $K3S_VERSION"
run hcloud server create \
  --name "$NAME" \
  --type "$TYPE" \
  --image "$IMAGE" \
  --location "$LOCATION" \
  --ssh-key "$SSH_KEY_NAME" \
  --firewall "$FIREWALL_NAME" \
  --user-data-from-file "$rendered"

if [[ "$DRY_RUN" == "1" ]]; then
  log "dry run: stopping before the cloud-init wait"
  exit 0
fi

ip="$(hcloud server ip "$NAME")"
target="$(ssh_target deploy "$ip")"

# ---------------------------------------------------------------------------
# Wait for cloud-init
# ---------------------------------------------------------------------------
log "waiting for cloud-init on $ip (timeout ${CLOUD_INIT_TIMEOUT}s)"
deadline=$((SECONDS + CLOUD_INIT_TIMEOUT))
ready=0
while (( SECONDS < deadline )); do
  if ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=5 \
    "$target" 'test -f /var/lib/travelnest/cloud-init-complete' >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 10
done

if (( !ready )); then
  warn "cloud-init did not finish within ${CLOUD_INIT_TIMEOUT}s"
  ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=5 \
    "$target" 'sudo cloud-init status --long; sudo tail -100 /var/log/cloud-init-output.log' ||
    warn "could not reach $target to collect logs"
  die "inspect the host and re-run bootstrap-cluster.sh once it is healthy"
fi

log "host ready: $target (k3s $(ssh_run "$target" 'sudo k3s --version | head -1'))"
log "next: make bootstrap-cluster HOST=$ip SSH_USER=deploy"
