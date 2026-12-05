#!/usr/bin/env bash
#
# Worker/MySQL/Redis/node telemetry sampler for the KVM/k3s lab. Runs INSIDE the
# VM (it needs pod IPs and the k3s kubectl), next to `vm-metrics-scraper.sh`,
# which already covers the API pods.
#
#   TN_TELEMETRY_DIR=/home/ubuntu/tn-telemetry \
#   TN_TELEMETRY_INTERVAL=5 \
#   ./vm-telemetry-collector.sh          # until /tmp/tn-telemetry.stop exists
#
# Writes one JSONL line per sample:
#   {"ts":"...","source":"worker","instance":"10.42.x.y","body":"<raw text>"}
#   {"ts":"...","source":"mysql","instance":"mysql-0","body":"<TSV status>"}
#   {"ts":"...","source":"redis","instance":"redis-0","body":"<INFO text>"}
#   {"ts":"...","source":"containers","instance":"node","body":"<kubectl top>"}
# and, when a source fails, `{"ts":...,"source":"mysql","error":"..."}` so a
# collector failure is recorded as missing data instead of looking like zero
# utilisation.
#
# Read-only: SHOW GLOBAL STATUS, redis INFO, /metrics and `kubectl top`. No SQL
# text, credentials or container env is written to the file.

set -uo pipefail

OUT_DIR="${TN_TELEMETRY_DIR:-/home/ubuntu/tn-telemetry}"
INTERVAL="${TN_TELEMETRY_INTERVAL:-5}"
STOP_FILE="${TN_TELEMETRY_STOP:-/tmp/tn-telemetry.stop}"
NAMESPACE="${TN_TELEMETRY_NAMESPACE:-travelnest}"
WORKER_SELECTOR="${TN_WORKER_SELECTOR:-app.kubernetes.io/name=worker}"
WORKER_METRICS_PORT="${TN_WORKER_METRICS_PORT:-4001}"

command -v jq >/dev/null || { echo "jq not found" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl not found" >&2; exit 1; }

mkdir -p "$OUT_DIR"
rm -f "$STOP_FILE"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$OUT_DIR/telemetry-$stamp.jsonl"
: >"$file"

k() { sudo k3s kubectl "$@"; }
now() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }

emit_body() { # source instance body
  jq -cn --arg ts "$(now)" --arg source "$1" --arg instance "$2" --arg body "$3" \
    '{ts:$ts,source:$source,instance:$instance,body:$body}' >>"$file"
}

emit_error() { # source instance error
  jq -cn --arg ts "$(now)" --arg source "$1" --arg instance "$2" --arg error "$3" \
    '{ts:$ts,source:$source,instance:$instance,error:$error}' >>"$file"
}

sample_workers() {
  local entries entry name ip body
  mapfile -t entries < <(
    k -n "$NAMESPACE" get pods -l "$WORKER_SELECTOR" \
      -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.status.podIP}{"\n"}{end}' 2>/dev/null
  )
  if [[ ${#entries[@]} -eq 0 ]]; then
    emit_error worker worker 'no worker pods found'
    return
  fi
  for entry in "${entries[@]}"; do
    [[ -z "$entry" ]] && continue
    name="${entry%% *}"
    ip="${entry##* }"
    if [[ -z "$ip" || "$ip" == "$name" ]]; then
      emit_error worker "$name" 'no pod IP'
      continue
    fi
    body="$(curl -fsS --max-time 3 "http://${ip}:${WORKER_METRICS_PORT}/metrics" 2>/dev/null)" || {
      emit_error worker "$name" "GET ${ip}:${WORKER_METRICS_PORT}/metrics failed"
      continue
    }
    emit_body worker "$name" "$body"
  done
}

sample_mysql() {
  local body
  body="$(
    k -n "$NAMESPACE" exec mysql-0 -- sh -c \
      'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -e "SHOW GLOBAL STATUS"' 2>/dev/null
  )" || {
    emit_error mysql mysql-0 'SHOW GLOBAL STATUS failed'
    return
  }
  [[ -z "$body" ]] && { emit_error mysql mysql-0 'empty SHOW GLOBAL STATUS'; return; }
  emit_body mysql mysql-0 "$body"
}

sample_redis() {
  local body
  body="$(k -n "$NAMESPACE" exec redis-0 -- redis-cli INFO 2>/dev/null)" || {
    emit_error redis redis-0 'redis INFO failed'
    return
  }
  [[ -z "$body" ]] && { emit_error redis redis-0 'empty redis INFO'; return; }
  emit_body redis redis-0 "$body"
}

sample_containers() {
  local body
  body="$(k -n "$NAMESPACE" top pods --no-headers 2>/dev/null)" || {
    emit_error containers node 'kubectl top failed'
    return
  }
  emit_body containers node "$body"
}

while [[ ! -f "$STOP_FILE" ]]; do
  sample_workers
  sample_mysql
  sample_redis
  sample_containers
  sleep "$INTERVAL"
done

echo "$file"
