#!/usr/bin/env bash
#
# Run a k6 suite from an ephemeral Hetzner Cloud server and delete it afterwards
# (even on Ctrl-C). The generator is created in the target's region so it is not
# the bottleneck and shares no CPU with the API.
#
#   ./run-on-hetzner.sh                      baseline read path, 12 peak VUs
#   ./run-on-hetzner.sh --vus 25             push harder
#   ./run-on-hetzner.sh --funnel --duration 5m
#   ./run-on-hetzner.sh --profile capacity --rate 20 --target staging
#   ./run-on-hetzner.sh --keep               leave the VM running
#
# Options:
#   --keep           do not delete the server (prints how to delete it)
#   --type TYPE      server type (default cx23)
#   --location LOC   Hetzner location (default hel1)
#   --name NAME      server name (default tn-loadgen-<timestamp>)
#   --skip-preflight skip the throttle check before the run
#
# Every other option (`--target`, `--profile`, `--rate`, `--vus`, `--funnel`,
# `--duration`, `--city`, `--dataset`, `--run-id`, ...) is resolved by
# `scripts/run/resolve-experiment.mjs`, exactly like `run.sh`.
#
# Costs: a cx23 is ~EUR 0.0104/h, billed per started hour, so a run costs about
# one cent. Deletion is the only thing that stops billing.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOADTEST_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

KEEP="${KEEP:-false}"
SERVER_TYPE="${SERVER_TYPE:-cx23}"
LOCATION="${LOCATION:-hel1}"
SERVER_NAME="${SERVER_NAME:-}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519_hetzner}"
SSH_OPTS=(-o "StrictHostKeyChecking=accept-new" -o "ConnectTimeout=5")

usage() { sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'; }

resolve_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --keep) KEEP="true"; shift ;;
    --type) SERVER_TYPE="$2"; shift 2 ;;
    --location) LOCATION="$2"; shift 2 ;;
    --name) SERVER_NAME="$2"; shift 2 ;;
    --skip-preflight) resolve_args+=(--no-preflight); shift ;;
    -h | --help) usage; exit 0 ;;
    *) resolve_args+=("$1"); shift ;;
  esac
done

jqget() { jq -r "$1" <<<"${resolved}"; }

tmp_dir="$(mktemp -d)"
creds_file="${tmp_dir}/credentials.json"
trap 'rm -rf "${tmp_dir}"' EXIT

resolved="$(node "${SCRIPT_DIR}/../run/resolve-experiment.mjs" "${resolve_args[@]}" --remote \
  --credentials-file "${creds_file}")"

if [[ "$(jqget '.config.dryRun')" == "true" ]]; then
  node "${SCRIPT_DIR}/../run/resolve-experiment.mjs" --describe "${resolve_args[@]}" --remote
  exit 0
fi

while IFS= read -r warning; do
  if [[ -n "${warning}" ]]; then printf 'warning: %s\n' "${warning}" >&2; fi
done < <(jq -r '.warnings[]?.message' <<<"${resolved}")

run_id="$(jqget '.config.runId')"
result_dir="$(jqget '.config.paths.runDir')"
suite="$(jqget '.config.suite.name')"
profile="$(jqget '.config.profile')"
base_url="$(jqget '.config.target.baseUrl')"
image="$(jqget '.config.k6.image')"
script="$(jqget '.config.suite.script')"
preflight="$(jqget '.config.preflight')"
pay="$(jqget '.config.payment.enabled')"

creds() { jq -r "$1" <"${creds_file}"; }

bypass_token="$(creds '.bypassToken')"
auth_token="$(creds '.authToken')"
username="$(creds '.username')"
password="$(creds '.password')"
realm="$(creds '.realm')"
client_id="$(creds '.clientId')"
keycloak_url="$(creds '.keycloakUrl')"

if [[ "${pay}" == "true" ]]; then
  printf '--remote cannot pay: the Stripe key must stay on this machine.\n' >&2
  exit 2
fi
if [[ "${suite}" == "funnel" && -z "${auth_token}" && -z "${password}" ]]; then
  printf 'funnel mode needs LOADTEST_PASSWORD or AUTH_TOKEN (see loadtest/README.md)\n' >&2
  exit 2
fi

command -v hcloud >/dev/null || { printf 'hcloud CLI not found\n' >&2; exit 1; }
command -v rsync >/dev/null || { printf 'rsync not found\n' >&2; exit 1; }
command -v jq >/dev/null || { printf 'jq not found\n' >&2; exit 1; }
[[ -f "${SSH_KEY}" ]] || { printf 'SSH key not found: %s\n' "${SSH_KEY}" >&2; exit 1; }

HCLOUD_SSH_KEY="${HCLOUD_SSH_KEY:-$(hcloud ssh-key list -o noheader -o columns=name | head -1)}"
[[ -n "${HCLOUD_SSH_KEY}" ]] || { printf 'no Hetzner SSH key in this project\n' >&2; exit 1; }

mkdir -p "${result_dir}"

USER_DATA="${tmp_dir}/cloud-init.yaml"
ENV_FILE="${tmp_dir}/run.env"
KNOWN_HOSTS="${tmp_dir}/known_hosts"
IP=""
CREATED="false"
FINISHED="false"
SUMMARY_RETRIEVED="false"
SERVER_NAME="${SERVER_NAME:-tn-loadgen-$(date +%s)}"

sed "s|__K6_IMAGE__|${image}|" "${LOADTEST_DIR}/cloud-init.yaml" >"${USER_DATA}"

ssh_run() {
  ssh -i "${SSH_KEY}" "${SSH_OPTS[@]}" -o "UserKnownHostsFile=${KNOWN_HOSTS}" "root@${IP}" "$@"
}

collect_results() {
  local rc=0
  rsync -az -e "ssh -i ${SSH_KEY} ${SSH_OPTS[*]} -o UserKnownHostsFile=${KNOWN_HOSTS}" \
    "root@${IP}:/root/loadtest/results/${run_id}/" "${result_dir}/" || rc=1
  if [[ ${rc} -eq 0 && -f "${result_dir}/summary.json" ]]; then
    SUMMARY_RETRIEVED="true"
  fi
  return ${rc}
}

cleanup() {
  local status=$?
  set +e
  if [[ "${CREATED}" == "true" && "${SUMMARY_RETRIEVED}" != "true" ]]; then
    printf '\ncollecting artifacts from the failed run...\n'
    collect_results
  fi
  # Finalize even when the VM was never created: a manifest stuck on "running"
  # is worse than one that says the run never started.
  if [[ "${FINISHED}" != "true" ]]; then
    local outcome="failed"
    [[ ${status} -eq 130 || ${status} -eq 143 ]] && outcome="interrupted"
    [[ -z "${SERVER_NAME}" ]] && outcome="aborted"
    node "${SCRIPT_DIR}/../run/run-record.mjs" finish --run-dir "${result_dir}" \
      --status "${outcome}" --exit-code "${status}" >/dev/null 2>&1
  fi
  if [[ "${CREATED}" == "true" ]]; then
    if [[ "${KEEP}" != "true" ]]; then
      printf '\ndeleting %s...\n' "${SERVER_NAME}"
      hcloud server delete "${SERVER_NAME}" >/dev/null && printf 'deleted\n'
    else
      printf '\nkept %s (%s) — delete it with: hcloud server delete %s\n' \
        "${SERVER_NAME}" "${IP}" "${SERVER_NAME}"
    fi
  fi
  rm -rf "${tmp_dir}"
  exit "${status}"
}
trap cleanup EXIT
# Run the EXIT trap on Ctrl-C too, so an interrupted run records its status.
trap 'exit 130' INT TERM

# Manifest first: if the VM creation or the run dies, the plan is still recorded.
printf '%s' "${resolved}" | jq -c '.config' |
  node "${SCRIPT_DIR}/../run/run-record.mjs" begin --run-dir "${result_dir}" --config - \
    --cache-policy "${CACHE_POLICY:-unknown}" \
    --generator-json "$(jq -nc --arg type "${SERVER_TYPE}" --arg location "${LOCATION}" \
      '{serverType: $type, location: $location}')" >/dev/null

# Verified deployment state is recorded for remote runs too; scaling comparisons
# read it from the manifest. Same contract and validation as scripts/run.sh.
if [[ -n "${DEPLOYMENT_JSON:-}" ]]; then
  if ! jq -e . >/dev/null 2>&1 <<<"${DEPLOYMENT_JSON}"; then
    printf 'DEPLOYMENT_JSON is not valid JSON\n' >&2
    exit 2
  fi
  node "${SCRIPT_DIR}/../run/run-record.mjs" update --run-dir "${result_dir}" \
    --patch-json "{\"deployment\": ${DEPLOYMENT_JSON}}" >/dev/null
fi

printf 'creating %s (%s, %s) in %s...\n' "${SERVER_NAME}" "${SERVER_TYPE}" "${image}" "${LOCATION}"
hcloud server create \
  --name "${SERVER_NAME}" \
  --type "${SERVER_TYPE}" \
  --image ubuntu-24.04 \
  --location "${LOCATION}" \
  --ssh-key "${HCLOUD_SSH_KEY}" \
  --user-data-from-file "${USER_DATA}" >/dev/null
CREATED="true"

IP="$(hcloud server list -o noheader -o columns=name,ipv4 |
  awk -v name="${SERVER_NAME}" '$1 == name { print $2; exit }')"
[[ -n "${IP}" ]] || { printf 'could not resolve the IP of %s\n' "${SERVER_NAME}" >&2; exit 1; }
printf 'server up: %s\n' "${IP}"

printf 'waiting for ssh'
for _ in $(seq 1 60); do
  if ssh_run true >/dev/null 2>&1; then printf ' ok\n'; break; fi
  printf '.'
  sleep 5
done
ssh_run true >/dev/null 2>&1 || { printf '\nssh never came up\n' >&2; exit 1; }

printf 'waiting for cloud-init (docker + %s)\n' "${image}"
ssh_run 'cloud-init status --wait >/dev/null 2>&1 || true'
for _ in $(seq 1 30); do
  if ssh_run 'docker info >/dev/null 2>&1'; then break; fi
  sleep 5
done
ssh_run 'docker info >/dev/null 2>&1' || { printf 'docker did not become ready\n' >&2; exit 1; }

# Location alone does not prove the generator is adequate; record what it has.
cat >"${tmp_dir}/generator.sh" <<'REMOTE'
set -eu
printf 'cpu=%s\n' "$(nproc)"
free -m | awk '/^Mem:/ {printf "memory=%s\n", $2}'
df -m / | awk 'NR==2 {printf "disk=%s\n", $4}'
REMOTE
GENERATOR="$(ssh_run 'sh -s' <"${tmp_dir}/generator.sh")"
CPU="$(sed -n 's/^cpu=//p' <<<"${GENERATOR}")"
MEMORY="$(sed -n 's/^memory=//p' <<<"${GENERATOR}")"
DISK="$(sed -n 's/^disk=//p' <<<"${GENERATOR}")"
printf 'generator: %s vCPU, %s MiB RAM, %s MiB free disk\n' "${CPU:-?}" "${MEMORY:-?}" "${DISK:-?}"
node "${SCRIPT_DIR}/../run/run-record.mjs" update --run-dir "${result_dir}" \
  --patch-json "$(jq -nc --argjson cpu "${CPU:-null}" --argjson memory "${MEMORY:-null}" \
    '{generator: {cpu: $cpu, memoryMiB: $memory}}')" >/dev/null

printf 'syncing suite...\n'
rsync -az --delete -e "ssh -i ${SSH_KEY} ${SSH_OPTS[*]} -o UserKnownHostsFile=${KNOWN_HOSTS}" \
  "${LOADTEST_DIR}/k6" "${LOADTEST_DIR}/lib" "${LOADTEST_DIR}/scripts" "root@${IP}:/root/loadtest/"

# The env file travels over stdin into a 0600 file: values never appear in argv
# on either machine, and the box is deleted at the end.
jq -j '.k6Env | to_entries[] | "\(.key)=\(.value)\n"' <<<"${resolved}" >"${ENV_FILE}"
printf 'RESULT_DIR=/out\n' >>"${ENV_FILE}"
if [[ -n "${bypass_token}" ]]; then
  printf 'BYPASS_TOKEN=%s\n' "${bypass_token}" >>"${ENV_FILE}"
fi
chmod 600 "${ENV_FILE}"
ssh_run 'umask 077 && cat > /root/run.env' <"${ENV_FILE}"

if [[ "${suite}" == "funnel" && -z "${auth_token}" ]]; then
  printf 'minting a guest token on the generator...\n'
  {
    printf 'KEYCLOAK_URL=%s\n' "${keycloak_url}"
    printf 'KEYCLOAK_REALM=%s\n' "${realm}"
    printf 'CLIENT_ID=%s\n' "${client_id}"
    printf 'LOADTEST_USERNAME=%s\n' "${username}"
  } >"${tmp_dir}/token.env"
  chmod 600 "${tmp_dir}/token.env"
  ssh_run 'umask 077 && cat > /root/.lt-token.env' <"${tmp_dir}/token.env"
  printf '%s' "${password}" | ssh_run 'umask 077 && cat > /root/.lt-pass'

  cat >"${tmp_dir}/verify-token.sh" <<'REMOTE'
set -eu
cd /root/loadtest
set -a; . /root/.lt-token.env; set +a
LOADTEST_PASSWORD="$(cat /root/.lt-pass)" ./scripts/infra/get-token.sh --verify
REMOTE
  ssh_run 'sh -s' <"${tmp_dir}/verify-token.sh"

  cat >"${tmp_dir}/mint-token.sh" <<'REMOTE'
set -eu
cd /root/loadtest
set -a; . /root/.lt-token.env; set +a
LOADTEST_PASSWORD="$(cat /root/.lt-pass)" ./scripts/infra/get-token.sh
REMOTE
  auth_token="$(ssh_run 'sh -s' <"${tmp_dir}/mint-token.sh")"
  ssh_run 'rm -f /root/.lt-pass /root/.lt-token.env'
  [[ -n "${auth_token}" ]] || { printf 'no AUTH_TOKEN from Keycloak\n' >&2; exit 1; }
  printf 'AUTH_TOKEN=%s\nALLOW_WRITES=true\n' "${auth_token}" | ssh_run 'cat >> /root/run.env'
fi

if [[ "${preflight}" == "true" ]]; then
  printf 'preflight: checking the target from the generator... '
  cat >"${tmp_dir}/preflight.sh" <<'REMOTE'
set -eu
set -a; . /root/run.env; set +a
curl -s -D - -o /dev/null --max-time 10 \
  -H "X-Load-Test-Token: ${BYPASS_TOKEN:-}" \
  "${BASE_URL}/api/v1/search/destinations/trending?limit=4"
REMOTE
  HEADERS="$(ssh_run 'sh -s' <"${tmp_dir}/preflight.sh")"
  if grep -qi '^ratelimit-limit' <<<"${HEADERS}"; then
    printf 'throttled\n' >&2
    printf 'the API returned RateLimit headers to the generator.\n' >&2
    printf 'Set RATE_LIMIT_BYPASS_TOKEN on the target and pass BYPASS_TOKEN, or run with --skip-preflight.\n' >&2
    exit 1
  fi
  printf 'ok\n'
fi

ssh_run "mkdir -p '/root/loadtest/results/${run_id}' && chmod 777 '/root/loadtest/results/${run_id}'"

cat >"${tmp_dir}/k6-run.sh" <<EOF
set -eu
exec docker run --rm --network host --user 0:0 \\
  --env-file /root/run.env \\
  -v /root/loadtest:/lt \\
  -v '/root/loadtest/results/${run_id}:/out' \\
  '${image}' run '/lt/k6/${script}'
EOF

printf '\nrunning %s/%s against %s on the generator\n\n' "${suite}" "${profile}" "${base_url}"
set +e
ssh_run 'sh -s' <"${tmp_dir}/k6-run.sh" 2>&1 | tee "${result_dir}/console.log"
status=${PIPESTATUS[0]}
set -e

printf 'collecting results...\n'
if ! collect_results; then
  printf 'no k6 artifacts retrieved (the console summary above is still valid)\n' >&2
fi

# Phase markers (soak/spike/recovery) become a first-class artifact.
node "${SCRIPT_DIR}/../analysis/extract-phases.mjs" --console "${result_dir}/console.log" \
  --out "${result_dir}/phases.json" >/dev/null 2>&1 || true

FINISHED="true"
note_args=()
if [[ ! -f "${result_dir}/summary.json" ]]; then note_args=(--note 'summary.json missing'); fi
node "${SCRIPT_DIR}/../run/run-record.mjs" finish --run-dir "${result_dir}" \
  --status "$([[ ${status} -eq 0 ]] && echo completed || echo failed)" \
  --exit-code "${status}" "${note_args[@]}" >/dev/null

printf '\nartifacts: %s/\n' "${result_dir}"
exit "${status}"
