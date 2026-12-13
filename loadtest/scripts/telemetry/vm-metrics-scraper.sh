#!/usr/bin/env bash
#
# Per-pod API metrics scraper for the KVM/k3s experiment. Runs INSIDE the VM
# (it needs to reach pod IPs and use k3s' kubectl), not on the generator host.
#
#   TN_METRICS_DIR=/home/ubuntu/tn-metrics \
#   TN_METRICS_INTERVAL=5 \
#   ./vm-metrics-scraper.sh           # runs until /tmp/tn-metrics.stop exists
#
# Writes one JSONL line per pod per interval:
#   {"ts":"...","pod":"...","ip":"10.42.x.y","metrics":"<raw /metrics text>"}
# plus one {"ts":...,"top":"<kubectl top output>"} line per interval. Copy the
# file out after the run; aggregate histogram buckets across replicas before
# computing quantiles (never average per-pod percentiles).
#
# Requirements in the VM: bash, curl, jq, and passwordless sudo for `k3s kubectl`.

set -euo pipefail

OUT_DIR="${TN_METRICS_DIR:-/home/ubuntu/tn-metrics}"
INTERVAL="${TN_METRICS_INTERVAL:-5}"
STOP_FILE="${TN_METRICS_STOP:-/tmp/tn-metrics.stop}"
SELECTOR="${TN_METRICS_SELECTOR:-app.kubernetes.io/name=api}"
NAMESPACE="${TN_METRICS_NAMESPACE:-travelnest}"

command -v jq >/dev/null || { echo "jq not found" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl not found" >&2; exit 1; }

mkdir -p "$OUT_DIR"
rm -f "$STOP_FILE"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$OUT_DIR/metrics-$stamp.jsonl"
: >"$file"

kubectl_cmd() { sudo k3s kubectl "$@"; }

while [[ ! -f "$STOP_FILE" ]]; do
  ts="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"

  mapfile -t pods < <(
    kubectl_cmd -n "$NAMESPACE" get pods -l "$SELECTOR" \
      -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.status.podIP}{"\n"}{end}' 2>/dev/null || true
  )

  for entry in "${pods[@]}"; do
    [[ -z "$entry" ]] && continue
    name="${entry%% *}"
    ip="${entry##* }"
    [[ -z "$ip" || "$ip" == "$name" ]] && continue

    body="$(curl -fsS --max-time 3 "http://${ip}:9464/metrics" 2>/dev/null || true)"
    [[ -z "$body" ]] && continue

    jq -cn --arg ts "$ts" --arg pod "$name" --arg ip "$ip" --arg metrics "$body" \
      '{ts:$ts,pod:$pod,ip:$ip,metrics:$metrics}' >>"$file"
  done

  top="$(kubectl_cmd -n "$NAMESPACE" top pods --no-headers 2>/dev/null || true)"
  if [[ -n "$top" ]]; then
    jq -cn --arg ts "$ts" --arg top "$top" '{ts:$ts,top:$top}' >>"$file"
  fi

  # MySQL counters for the tuning experiments: connection pressure, row-lock
  # waits, buffer-pool reads (hit ratio) and uptime (restart detection). The
  # container's own shell expands the password, so it never appears on the host.
  mysql_status="$(kubectl_cmd -n "$NAMESPACE" exec mysql-0 -- sh -c \
    "mysql -N -B -uroot -p\"\$MYSQL_ROOT_PASSWORD\" -e \"SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_running','Threads_connected','Queries','Slow_queries','Innodb_row_lock_waits','Innodb_deadlocks','Created_tmp_disk_tables','Innodb_buffer_pool_read_requests','Innodb_buffer_pool_reads','Uptime','Aborted_connects','Threads_created'); SHOW GLOBAL VARIABLES WHERE Variable_name IN ('innodb_buffer_pool_size','max_connections','innodb_flush_log_at_trx_commit')\"" \
    2>/dev/null || true)"
  if [[ -n "$mysql_status" ]]; then
    jq -cn --arg ts "$ts" --arg mysql "$mysql_status" '{ts:$ts,mysql:$mysql}' >>"$file"
  fi

  sleep "$INTERVAL"
done

echo "$file"
