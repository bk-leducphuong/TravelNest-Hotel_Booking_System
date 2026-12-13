#!/usr/bin/env bash
#
# Bounded generator sampler for local/Docker runs.
#
#   ./generator-sampler.sh --out results/run-x/generator.jsonl \
#     --container tn-k6-1234 [--interval 2] [--stop-file /tmp/x.stop]
#
# Runs on the generator host, next to k6. Records CPU/memory of the k6
# container and the host load average, because a dropped-iteration run must be
# attributable to the application *or* to a starved generator. Writes one JSONL
# line per interval in the same schema as the other collectors:
#
#   {"ts":"...","source":"generator","instance":"host","body":"{\"cpuPercent\":..,\"memBytes\":..,\"load1\":..}"}
#
# Read-only (`docker stats`, /proc/loadavg). Missing container is recorded as an
# error, never as zero CPU.

set -uo pipefail

OUT=""
CONTAINER=""
INTERVAL=2
STOP_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --container) CONTAINER="$2"; shift 2 ;;
    --interval) INTERVAL="$2"; shift 2 ;;
    --stop-file) STOP_FILE="$2"; shift 2 ;;
    -h | --help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$OUT" && -n "$CONTAINER" ]] || { echo "--out and --container are required" >&2; exit 2; }
command -v jq >/dev/null || { echo "jq not found" >&2; exit 1; }
[[ -z "$STOP_FILE" ]] && STOP_FILE="/tmp/tn-generator-${CONTAINER}.stop"
rm -f "$STOP_FILE"
mkdir -p "$(dirname "$OUT")"
: >"$OUT"

now() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }

# docker stats prints "12.34% 123.4MiB / 1GiB"; keep the numbers we need.
stats_line() {
  docker stats --no-stream --format '{{.CPUPerc}}|{{.MemUsage}}' "$CONTAINER" 2>/dev/null
}

mem_to_bytes() {
  local raw="${1%% *}"
  [[ -z "$raw" ]] && { echo null; return; }
  local unit="${raw: -3}"
  local number="${raw%???}"
  [[ "$unit" != "MiB" && "$unit" != "GiB" && "$unit" != "KiB" ]] && {
    unit="${raw: -2}"
    number="${raw%??}"
  }
  case "$unit" in
    KiB) jq -n --argjson n "$number" '$n * 1024' ;;
    MiB) jq -n --argjson n "$number" '$n * 1024 * 1024' ;;
    GiB) jq -n --argjson n "$number" '$n * 1024 * 1024 * 1024' ;;
    *) echo null ;;
  esac
}

while [[ ! -f "$STOP_FILE" ]]; do
  ts="$(now)"
  line="$(stats_line)"
  load1="$(awk '{print $1}' /proc/loadavg 2>/dev/null || echo null)"
  if [[ -z "$line" ]]; then
    jq -cn --arg ts "$ts" --arg error "container ${CONTAINER} not running" \
      '{ts:$ts,source:"generator",instance:"host",error:$error}' >>"$OUT"
  else
    cpu="${line%%|*}"
    cpu="${cpu%\%}"
    mem="$(mem_to_bytes "${line##*|}")"
    body="$(jq -cn --argjson cpu "${cpu:-null}" --argjson mem "${mem:-null}" \
      --argjson load "${load1:-null}" \
      '{cpuPercent:$cpu, memBytes:$mem, load1:$load}')"
    jq -cn --arg ts "$ts" --arg body "$body" \
      '{ts:$ts,source:"generator",instance:"host",body:$body}' >>"$OUT"
  fi
  sleep "$INTERVAL"
done

echo "$OUT"
