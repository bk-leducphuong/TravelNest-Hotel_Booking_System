#!/usr/bin/env bash
#
# Local telemetry sampler for a lab API/worker on this machine.
#
#   ./loadtest/scripts/telemetry/local-telemetry-collector.sh --out /tmp/p7.jsonl \
#     --api-url http://localhost:3204 --worker-url http://localhost:4001 \
#     --interval 2
#
# Writes the same JSONL shapes the existing analyzers understand:
#   {ts,pod,ip,metrics}                    API /metrics text
#   {ts,source:"worker",instance,body}     worker /metrics text
#   {ts,source:"mysql",instance,body}      SHOW GLOBAL STATUS
#   {ts,source:"redis",instance,body}      redis INFO
#
# Read-only. Stop it with Ctrl-C or by creating --stop-file.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

OUT="${1:-}"
API_URL="${LOADTEST_LOCAL_API_URL:-http://localhost:3000}"
WORKER_URL="${LOADTEST_LOCAL_WORKER_URL:-http://localhost:4001}"
MYSQL_ENV_FILE="${MYSQL_ENV_FILE:-${REPO_ROOT}/server/.env.development}"
REDIS_CONTAINER="${REDIS_CONTAINER:-travelnest-redis}"
INTERVAL="${LOADTEST_LOCAL_INTERVAL:-2}"
STOP_FILE="${LOADTEST_LOCAL_STOP:-/tmp/tn-local-telemetry.stop}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --api-url) API_URL="$2"; shift 2 ;;
    --worker-url) WORKER_URL="$2"; shift 2 ;;
    --mysql-env-file) MYSQL_ENV_FILE="$2"; shift 2 ;;
    --redis-container) REDIS_CONTAINER="$2"; shift 2 ;;
    --interval) INTERVAL="$2"; shift 2 ;;
    --stop-file) STOP_FILE="$2"; shift 2 ;;
    -h | --help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

[[ -n "${OUT}" ]] || { echo "--out is required" >&2; exit 2; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl is required" >&2; exit 1; }
mkdir -p "$(dirname "${OUT}")"
rm -f "${STOP_FILE}"
: >"${OUT}"

now() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }

emit_api() {
  local body
  body="$(curl -fsS --max-time 3 "${API_URL}/metrics" 2>/dev/null)" || return 1
  jq -cn --arg ts "$(now)" --arg pod api-local --arg ip 127.0.0.1 --arg metrics "${body}" \
    '{ts:$ts,pod:$pod,ip:$ip,metrics:$metrics}' >>"${OUT}"
}

emit_worker() {
  local body
  body="$(curl -fsS --max-time 3 "${WORKER_URL}/metrics" 2>/dev/null)" || return 1
  jq -cn --arg ts "$(now)" --arg instance worker-local --arg body "${body}" \
    '{ts:$ts,source:"worker",instance:$instance,body:$body}' >>"${OUT}"
}

emit_mysql() {
  local body
  body="$(ENV_FILE="${MYSQL_ENV_FILE}" "${REPO_ROOT}/server/scripts/infra/mysql.sh" \
    -N -B -e "SHOW GLOBAL STATUS" 2>/dev/null)" || return 1
  jq -cn --arg ts "$(now)" --arg instance mysql-local --arg body "${body}" \
    '{ts:$ts,source:"mysql",instance:$instance,body:$body}' >>"${OUT}"
}

emit_redis() {
  local body
  body="$(docker exec "${REDIS_CONTAINER}" redis-cli INFO 2>/dev/null)" || return 1
  jq -cn --arg ts "$(now)" --arg instance redis-local --arg body "${body}" \
    '{ts:$ts,source:"redis",instance:$instance,body:$body}' >>"${OUT}"
}

while [[ ! -f "${STOP_FILE}" ]]; do
  emit_api || true
  emit_worker || true
  emit_mysql || true
  emit_redis || true
  sleep "${INTERVAL}"
done

echo "${OUT}"
