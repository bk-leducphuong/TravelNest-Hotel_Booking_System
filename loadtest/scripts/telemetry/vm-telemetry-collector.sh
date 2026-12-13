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
#   {"ts":"...","source":"node","instance":"node","body":"<proc/cgroup sample>"}
#   {"ts":"...","source":"pods","instance":"node","body":"<pod restart JSON>"}
# and, when a source fails, `{"ts":...,"source":"mysql","error":"..."}` so a
# collector failure is recorded as missing data instead of looking like zero
# utilisation.
#
# Read-only: SHOW GLOBAL STATUS, redis INFO, /metrics, `kubectl get/top`, /proc
# and /sys/fs/cgroup. No SQL text, credentials or container env is written to
# the file.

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
      'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -e "
        SHOW GLOBAL STATUS;
        SELECT '"'"'Config_Innodb_buffer_pool_size'"'"', @@innodb_buffer_pool_size
        UNION ALL SELECT '"'"'Config_max_connections'"'"', @@max_connections
        UNION ALL SELECT '"'"'Config_innodb_flush_log_at_trx_commit'"'"', @@innodb_flush_log_at_trx_commit
        UNION ALL SELECT '"'"'Config_sync_binlog'"'"', @@sync_binlog;"' 2>/dev/null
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

# Node CPU/memory/disk and aggregated container-cgroup throttling. The cgroup
# fields are -1 when they cannot be read: that is unknown, not zero throttling.
sample_node() {
  local load cpu memory disk diskio cgroup version periods throttled usec ooms found file dir
  load="$(awk '{print $1}' /proc/loadavg 2>/dev/null || echo -1)"
  cpu="$(awk '/^cpu /{print $2,$3,$4,$5,$6,$7,$8,$9}' /proc/stat 2>/dev/null || true)"
  memory="$(
    awk '/^MemTotal:|^MemAvailable:|^SwapTotal:|^SwapFree:/{value[$1]=$2}
         END {print value["MemTotal:"]+0, value["MemAvailable:"]+0, value["SwapTotal:"]+0, value["SwapFree:"]+0}' \
      /proc/meminfo 2>/dev/null || true
  )"
  disk="$(df -Pk / 2>/dev/null | awk 'NR==2 {gsub("%","",$5); print $5, $2, $4}')"
  diskio=0
  for dev in /sys/block/*; do
    case "$(basename "$dev")" in
      loop* | ram* | zram* | sr* | fd*) continue ;;
    esac
    [[ -r "$dev/stat" ]] || continue
    read -r _ _ _ _ _ _ _ _ _ _ _ _ ioms _ <"$dev/stat" || continue
    diskio=$((diskio + ${ioms:-0}))
  done

  version=0
  [[ -f /sys/fs/cgroup/cgroup.controllers ]] && version=2
  [[ "$version" -eq 0 && -f /sys/fs/cgroup/cpu/cpu.stat ]] && version=1
  periods=-1 throttled=-1 usec=-1 ooms=-1 found=0
  if [[ "$version" -eq 2 ]]; then
    periods=0 throttled=0 usec=0 ooms=0
    while IFS= read -r file; do
      found=1
      read -r p t u < <(
        awk '$1 == "nr_periods" {p = $2} $1 == "nr_throttled" {t = $2}
             $1 == "throttled_usec" {u = $2}
             END {print p+0, t+0, u+0}' "$file" 2>/dev/null
      )
      periods=$((periods + p))
      throttled=$((throttled + t))
      usec=$((usec + u))
      dir="$(dirname "$file")"
      if [[ -r "$dir/memory.events" ]]; then
        oom="$(awk '$1 == "oom_kill" {print $2}' "$dir/memory.events" 2>/dev/null)"
        [[ -n "$oom" ]] && ooms=$((ooms + oom))
      fi
    done < <(find /sys/fs/cgroup -maxdepth 9 -path '*kubepods*' -name cpu.stat 2>/dev/null)
  fi
  if [[ "$found" -eq 0 ]]; then
    periods=-1 throttled=-1 usec=-1 ooms=-1
  fi

  emit_body_node "$(printf 'load1 %s\ncpu %s\nmemory %s\ndisk %s\ndiskio %s\ncgroup %s %s %s %s %s' \
    "${load:- -1}" "${cpu:- -1 -1 -1 -1 -1 -1 -1 -1}" "${memory:-0 0 0 0}" \
    "${disk:- -1 -1 -1}" "${diskio:- -1}" "$version" "$periods" "$throttled" "$usec" "$ooms")"
}

emit_body_node() {
  jq -cn --arg ts "$(now)" --arg source node --arg instance node --arg body "$1" \
    '{ts:$ts,source:$source,instance:$instance,body:$body}' >>"$file"
}

sample_pods() {
  local body
  body="$(
    k -n "$NAMESPACE" get pods -o json 2>/dev/null |
      jq -c '[.items[] | {
        name: .metadata.name,
        phase: .status.phase,
        restarts: ([.status.containerStatuses[]?.restartCount] | add // 0),
        ready: ([.status.containerStatuses[]?.ready] | all),
        containers: ((.status.containerStatuses // []) | length)
      }]'
  )" || {
    emit_error pods node 'kubectl get pods failed'
    return
  }
  [[ -z "$body" || "$body" == "null" ]] && {
    emit_error pods node 'kubectl get pods returned no pods'
    return
  }
  emit_body pods node "$body"
}

while [[ ! -f "$STOP_FILE" ]]; do
  sample_workers
  sample_mysql
  sample_redis
  sample_containers
  sample_node
  sample_pods
  sleep "$INTERVAL"
done

echo "$file"
