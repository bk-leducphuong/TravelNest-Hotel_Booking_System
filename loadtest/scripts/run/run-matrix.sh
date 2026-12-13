#!/usr/bin/env bash
#
# Run a capacity matrix: a warm-up, then one constant-arrival-rate run per rate,
# stopping at the first failing rate and repeating the last passing rate.
#
#   ./loadtest/scripts/run/run-matrix.sh --target local
#   ./loadtest/scripts/run/run-matrix.sh --target staging \
#     --experiment loadtest/experiments/capacity.json
#   ./loadtest/scripts/run/run-matrix.sh --target local --dry-run
#
# The experiment JSON is the source of rates, duration, warm-up and target. Any
# other flag (--city, --dataset, --base-url, ...) is forwarded to run.sh, except
# the experiment-owned ones (--rate, --duration, --profile, --target), which the
# experiment wins.
#
# Artifacts land in loadtest/results/<matrix-id>/:
#   warmup/  r5/  r10/  r20/   one run directory per measurement
#   matrix.json                rates, statuses, last passing / first failing
#
# Exit status: 0 if at least one rate passed, 1 if the lowest rate already
# failed (or a run could not start), 2 for an invalid experiment.
#
# Requires an explicit target (`--target`, or `target` in the experiment): a
# capacity run against prod by accident is exactly the kind of surprise this
# harness exists to prevent.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOADTEST_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

EXPERIMENT="${LOADTEST_DIR}/experiments/capacity.json"
TARGET_ARG=""
REPEAT_ARG=""
VARIANT_ARG=""
DRY_RUN="false"
passthrough=()

usage() {
  sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'
  printf '\nexperiment schema: %s/experiments/README.md\n' "${LOADTEST_DIR}"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --experiment) EXPERIMENT="$2"; shift 2 ;;
    --target) TARGET_ARG="$2"; shift 2 ;;
    --repeat) REPEAT_ARG="$2"; shift 2 ;;
    --variant) VARIANT_ARG="$2"; shift 2 ;;
    --dry-run) DRY_RUN="true"; shift ;;
    -h | --help) usage; exit 0 ;;
    *) passthrough+=("$1"); shift ;;
  esac
done

[[ -f "${EXPERIMENT}" ]] || { printf 'experiment not found: %s\n' "${EXPERIMENT}" >&2; exit 2; }

spec="$(node "${SCRIPT_DIR}/validate-experiment.mjs" "${EXPERIMENT}")"
specget() { jq -r "$1" <<<"${spec}"; }

name="$(specget '.experiment.name')"
target="${TARGET_ARG:-$(specget '.experiment.target')}"
duration="$(specget '.experiment.measurement.duration')"
time_unit="$(specget '.experiment.measurement.timeUnit')"
repeats="${REPEAT_ARG:-$(specget '.experiment.candidateRepeats')}"
stop_on_failure="$(specget '.experiment.stopOnFailure')"
warmup_enabled="$(specget '.experiment.warmup.enabled')"
workload_city="$(specget '.experiment.workload.city // empty')"
workload_dataset="$(specget '.experiment.workload.dataset // empty')"
variant="${VARIANT_ARG:-${VARIANT:-$(specget '.experiment.variant // empty')}}"
confirmation_enabled="$(specget '.experiment.confirmation.enabled // false')"
confirm_failing="$(specget '.experiment.confirmation.confirmFailing // false')"
interleave="$(specget '.experiment.confirmation.interleave // false')"

matrix_id="${MATRIX_ID:-capacity-$(printf '%s' "${name}" | tr -c 'A-Za-z0-9._-' '-')-$(date -u +%Y%m%dT%H%M%SZ)}"
matrix_dir="${LOADTEST_DIR}/results/${matrix_id}"

common_args=(--target "${target}" --profile capacity --duration "${duration}" --time-unit "${time_unit}")
if [[ -n "${workload_city}" ]]; then common_args+=(--city "${workload_city}"); fi
if [[ -n "${workload_dataset}" ]]; then common_args+=(--dataset "${workload_dataset}"); fi
if [[ -n "${variant}" ]]; then common_args+=(--variant "${variant}"); fi

rates="$(specget '.experiment.rates[]')"

if [[ "${DRY_RUN}" == "true" ]]; then
  printf 'matrix %s — %s rates: %s\n\n' "${matrix_id}" "${name}" "${rates//$'\n'/ }"
  while read -r rate; do
    [[ -z "${rate}" ]] && continue
    printf '=== rate %s/s ===\n' "${rate}"
    "${SCRIPT_DIR}/../run.sh" "${passthrough[@]}" "${common_args[@]}" --rate "${rate}" --dry-run
    printf '\n'
  done <<<"${rates}"
  exit 0
fi

mkdir -p "${matrix_dir}"
runs_tsv="${matrix_dir}/runs.tsv"
: >"${runs_tsv}"
started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

record() {
  printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" >>"${runs_tsv}"
}

# One warm-up at a low rate, so the measurement runs start on a warm cache. The
# warm-up gets its own run directory and is never mixed into a percentile.
if [[ "${warmup_enabled}" == "true" ]]; then
  warmup_rate="$(specget '.experiment.warmup.rate')"
  warmup_duration="$(specget '.experiment.warmup.duration')"
  printf 'warm-up: %s/s for %s\n' "${warmup_rate}" "${warmup_duration}"
  set +e
  "${SCRIPT_DIR}/../run.sh" "${passthrough[@]}" "${common_args[@]}" \
    --rate "${warmup_rate}" --duration "${warmup_duration}" \
    --run-id warmup --results-root "${matrix_dir}" </dev/null
  warmup_status=$?
  set -e
  record "warmup" "${warmup_rate}" "$([[ ${warmup_status} -eq 0 ]] && echo passed || echo failed)" "${matrix_dir}/warmup" "warmup"
  printf '\n'
  # A warm-up that crosses the error/latency thresholds means the baseline is
  # not ready; measuring a ladder from there would record recovery, not capacity.
  if [[ ${warmup_status} -ne 0 ]]; then
    printf 'warm-up failed (exit %s); refusing to measure from an unverified baseline\n' "${warmup_status}" >&2
    exit 1
  fi
fi

last_passing=""
first_failing=""
failed=false

while read -r rate; do
  [[ -z "${rate}" ]] && continue

  run_id="r${rate}"
  printf '=== rate %s/s ===\n' "${rate}"
  set +e
  "${SCRIPT_DIR}/../run.sh" "${passthrough[@]}" "${common_args[@]}" \
    --rate "${rate}" --run-id "${run_id}" --results-root "${matrix_dir}" </dev/null
  status=$?
  set -e

  if [[ ${status} -eq 0 ]]; then
    record "measurement" "${rate}" "passed" "${matrix_dir}/${run_id}" "sweep"
    last_passing="${rate}"
  else
    record "measurement" "${rate}" "failed" "${matrix_dir}/${run_id}" "sweep"
    first_failing="${rate}"
    printf '\nrate %s/s failed (exit %s)\n' "${rate}" "${status}"
    if [[ "${stop_on_failure}" == "true" ]]; then
      failed=true
      break
    fi
  fi
  printf '\n'
done <<<"${rates}"

# Confirm the boundary: total executions per rate = candidateRepeats, including
# the sweep run itself. The first failing rate can be re-run too, because "it
# failed once" is not a boundary any more than "it passed once" is capacity.
run_confirmation() {
  local rate="$1" role="$2" index="$3"
  local run_id="r${rate}-confirm${index}"
  printf '=== confirming %s/s (%s, execution %s of %s) ===\n' \
    "${rate}" "${role}" "${index}" "${repeats}"
  set +e
  "${SCRIPT_DIR}/../run.sh" "${passthrough[@]}" "${common_args[@]}" \
    --rate "${rate}" --run-id "${run_id}" --results-root "${matrix_dir}" </dev/null
  local status=$?
  set -e
  record "confirmation" "${rate}" \
    "$([[ ${status} -eq 0 ]] && echo passed || echo failed)" \
    "${matrix_dir}/${run_id}" "${role}"
  printf '\n'
}

if [[ -n "${last_passing}" && "${repeats}" -gt 1 && "${confirmation_enabled}" == "true" ]]; then
  if [[ "${interleave}" == "true" && "${confirm_failing}" == "true" && -n "${first_failing}" ]]; then
    for rep in $(seq 2 "${repeats}"); do
      run_confirmation "${last_passing}" "passing" "${rep}"
      run_confirmation "${first_failing}" "failing" "${rep}"
    done
  else
    for rep in $(seq 2 "${repeats}"); do
      run_confirmation "${last_passing}" "passing" "${rep}"
    done
    if [[ "${confirm_failing}" == "true" && -n "${first_failing}" ]]; then
      for rep in $(seq 2 "${repeats}"); do
        run_confirmation "${first_failing}" "failing" "${rep}"
      done
    fi
  fi
fi

finished_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

node "${SCRIPT_DIR}/../analysis/matrix-summary.mjs" \
  --matrix-dir "${matrix_dir}" \
  --matrix-id "${matrix_id}" \
  --experiment "${EXPERIMENT}" \
  --target "${target}" \
  --variant "${variant}" \
  --last-passing "${last_passing}" \
  --first-failing "${first_failing}" \
  --confirmation-enabled "${confirmation_enabled}" \
  --confirm-failing "${confirm_failing}" \
  --interleave "${interleave}" \
  --started-at "${started_at}" \
  --finished-at "${finished_at}"

measurement_dirs=()
while read -r dir; do
  [[ -z "${dir}" ]] && continue
  if [[ -f "${dir}/summary.json" && -f "${dir}/manifest.json" ]]; then
    measurement_dirs+=("${dir}")
  fi
done < <(jq -r '.runs[] | select(.kind == "measurement") | .dir' "${matrix_dir}/matrix.json")

printf '\nmatrix result\n'
printf '─────────────\n'
if [[ ${#measurement_dirs[@]} -gt 0 ]]; then
  node "${SCRIPT_DIR}/../analysis/compare-results.mjs" --matrix "${measurement_dirs[@]}"
fi

printf '\nmatrix.json: %s/matrix.json\n' "${matrix_dir}"

# Repeat statistics per rate, with missing summaries named rather than dropped.
node "${SCRIPT_DIR}/../analysis/analyze-matrix.mjs" --matrix-dir "${matrix_dir}" >/dev/null 2>&1 || true

if [[ -z "${last_passing}" ]]; then
  printf 'no rate passed: lower the rates before drawing any conclusion\n' >&2
  exit 1
fi

if [[ "${failed}" == "true" || -n "${first_failing}" ]]; then
  printf 'boundary: last passing %s/s, first failing %s/s\n' "${last_passing}" "${first_failing:-n/a}"
  mixed="$(jq -c '.mixedRates' "${matrix_dir}/matrix.json")"
  if [[ "${mixed}" != "[]" ]]; then
    printf 'mixed outcomes at: %s/s — report the spread, not the best run\n' "${mixed}"
  fi
else
  printf 'no failing rate reached: report %s/s as a LOWER BOUND, not a maximum\n' "${last_passing}"
fi
exit 0
