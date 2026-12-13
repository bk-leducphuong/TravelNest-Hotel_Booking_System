#!/usr/bin/env bash
#
# Concurrent-booking correctness run for one fixture.
#
#   ./loadtest/scripts/run/run-contention.sh --target local \
#     --fixture loadtest/fixtures/generated/<id>.json --case last-room
#
# What it does:
#   1. resolve + validate the run (same resolver as every other suite);
#   2. reset only this fixture's allocations to the case's capacity;
#   3. mint identities and prepare the untimed hold/booking/quote;
#   4. run the contention case in Docker;
#   5. verify the database state (always, even when k6 fails);
#   6. write manifest.json + summary.json + verification.json + console.log.
#
# Exit status is 0 only when k6 passed AND verification passed. A failed
# threshold or a failed invariant both produce a non-zero result.
#
# Fixtures are local-stack only: creating inventory outside the local environment
# needs an explicit strategy that this script does not guess at.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOADTEST_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
REPO_ROOT="$(cd "${LOADTEST_DIR}/.." && pwd)"
MYSQL_ENV_FILE="${MYSQL_ENV_FILE:-server/.env.development}"

for arg in "$@"; do
  case "${arg}" in
    -h | --help) exec node "${SCRIPT_DIR}/resolve-experiment.mjs" --help ;;
  esac
done

jqget() { jq -r "$1" <<<"${resolved}"; }

# `--case all` expands into one run per case, each with its own run id. The
# recursion is guarded so `--case all` is never re-expanded.
if [[ "${LOADTEST_CONTENTION_EXPANDED:-0}" != "1" ]]; then
  case_value=""
  base_run_id=""
  args=("$@")
  for ((i = 0; i < ${#args[@]}; i++)); do
    case "${args[$i]}" in
      --case) case_value="${args[$((i + 1))]:-}" ;;
      --case=*) case_value="${args[$i]#--case=}" ;;
      --run-id) base_run_id="${args[$((i + 1))]:-}" ;;
      --run-id=*) base_run_id="${args[$i]#--run-id=}" ;;
    esac
  done

  if [[ "${case_value}" == "all" ]]; then
    base_run_id="${base_run_id:-contention-$(date -u +%Y%m%dT%H%M%SZ)}"
    filtered=()
    skip_next="false"
    for ((i = 0; i < ${#args[@]}; i++)); do
      if [[ "${skip_next}" == "true" ]]; then
        skip_next="false"
        continue
      fi
      case "${args[$i]}" in
        --case | --run-id) skip_next="true" ;;
        --case=* | --run-id=*) ;;
        *) filtered+=("${args[$i]}") ;;
      esac
    done

    failed=0
    for case_name in last-room limited-stock hold-expiry duplicate-booking cancellation-retry duplicate-payment-event; do
      printf '\n=== contention case: %s ===\n' "${case_name}"
      if ! LOADTEST_CONTENTION_EXPANDED=1 "${SCRIPT_DIR}/run-contention.sh" \
        "${filtered[@]}" --case "${case_name}" --run-id "${base_run_id}-${case_name}"; then
        failed=1
        printf 'case %s failed; stopping\n' "${case_name}" >&2
        break
      fi
    done
    exit "${failed}"
  fi
fi

tmp_dir="$(mktemp -d)"
creds_file="${tmp_dir}/credentials.json"
trap 'rm -rf "${tmp_dir}"' EXIT

resolved="$(node "${SCRIPT_DIR}/resolve-experiment.mjs" "$@" --suite contention --credentials-file "${creds_file}")"

if [[ "$(jqget '.config.dryRun')" == "true" ]]; then
  node "${SCRIPT_DIR}/resolve-experiment.mjs" --describe "$@" --suite contention
  printf '\nplanned contention operations:\n'
  fixture_rel="$(jqget '.config.contention.fixture')"
  case_name="$(jqget '.config.contention.case')"
  if [[ "${case_name}" == "all" ]]; then
    printf '  - run every case: last-room, limited-stock, hold-expiry, duplicate-booking, cancellation-retry, duplicate-payment-event\n'
  else
    fixture_path="${fixture_rel}"
    if [[ "${fixture_rel}" != /* ]]; then fixture_path="${REPO_ROOT}/${fixture_rel}"; fi
    node "${SCRIPT_DIR}/../fixtures/contention-prepare.mjs" --fixture "${fixture_path}" --case "${case_name}" --dry-run \
      --run-id plan --out "${tmp_dir}/context.json"
  fi
  printf '\ndry run: nothing was started.\n'
  exit 0
fi

while IFS= read -r warning; do
  if [[ -n "${warning}" ]]; then printf 'warning: %s\n' "${warning}" >&2; fi
done < <(jq -r '.warnings[]?.message' <<<"${resolved}")

run_id="$(jqget '.config.runId')"
result_dir="$(jqget '.config.paths.runDir')"
target="$(jqget '.config.target.name')"
image="$(jqget '.config.k6.image')"
case_name="$(jqget '.config.contention.case')"
fixture_rel="$(jqget '.config.contention.fixture')"
generator="$(jqget '.config.generator.name')"

if [[ "${generator}" != "local" ]]; then
  printf 'contention fixtures are local-stack only; run without --remote\n' >&2
  exit 2
fi

if [[ "${fixture_rel}" = /* ]]; then
  fixture="${fixture_rel}"
else
  fixture="${REPO_ROOT}/${fixture_rel}"
fi
[[ -f "${fixture}" ]] || {
  printf 'fixture not found: %s\n' "${fixture}" >&2
  printf 'create one with: make loadtest-fixtures TARGET=local\n' >&2
  exit 2
}

plan_json="$(node "${SCRIPT_DIR}/../fixtures/prepare-fixtures.mjs" --fixture "${fixture}" --plan --case "${case_name}")"
capacity="$(jq -r '.plan.capacity' <<<"${plan_json}")"
vu_count="$(jq -r '.plan.vuCount' <<<"${plan_json}")"
expected_accepted="$(jq -r '.plan.expectedAccepted // "n/a"' <<<"${plan_json}")"

printf 'contention: %s on %s\n' "${case_name}" "${target}"
printf 'fixture:    %s\n' "${fixture}"
printf 'plan:       %s VUs, capacity %s per night%s\n' "${vu_count}" "${capacity}" \
  "$([[ "${expected_accepted}" == "n/a" ]] && echo "" || echo ", expected accepted ${expected_accepted}")"

mkdir -p "${result_dir}"

finished="false"
cleanup() {
  local status=$?
  set +e
  if [[ "${finished}" != "true" ]]; then
    local outcome="failed"
    [[ ${status} -eq 130 || ${status} -eq 143 ]] && outcome="interrupted"
    [[ ${status} -eq 2 ]] && outcome="aborted"
    node "${SCRIPT_DIR}/run-record.mjs" finish --run-dir "${result_dir}" \
      --status "${outcome}" --exit-code "${status}" >/dev/null
  fi
  rm -rf "${tmp_dir}"
  exit "${status}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

printf '%s' "${resolved}" | jq -c '.config' |
  node "${SCRIPT_DIR}/run-record.mjs" begin --run-dir "${result_dir}" --config - \
    --cache-policy "${CACHE_POLICY:-unknown}" >/dev/null

node "${SCRIPT_DIR}/run-record.mjs" update --run-dir "${result_dir}" --patch-json "$(
  jq -nc --arg case "${case_name}" --arg fixture "$(jq -r '.runId' "${fixture}")" \
    --argjson capacity "${capacity}" --argjson vu "${vu_count}" \
    '{contention: {case: $case, fixtureRunId: $fixture, capacity: $capacity, vuCount: $vu}, verification: {required: true}}'
)" >/dev/null

printf '\nresetting fixture inventory to capacity %s...\n' "${capacity}"
node "${SCRIPT_DIR}/../fixtures/prepare-fixtures.mjs" --fixture "${fixture}" --reset \
  --total-rooms "${capacity}" --mysql-env-file "${MYSQL_ENV_FILE}"

printf 'preparing identities and untimed state...\n'
jq -c '.config' <<<"${resolved}" >"${tmp_dir}/resolved.json"
printf '%s' "${resolved}" >"${tmp_dir}/full.json"
node "${SCRIPT_DIR}/../fixtures/contention-prepare.mjs" --fixture "${fixture}" --case "${case_name}" \
  --run-id "${run_id}" --out "${tmp_dir}/context.json" \
  --k6-env-file "${tmp_dir}/run.env" --resolved "${tmp_dir}/full.json"

# Hold expiry is measured, not simulated: force the prepared hold past its
# expires_at and wait for the BullMQ worker to release it. Without the worker the
# case cannot be measured, so it aborts instead of pretending to pass.
if [[ "${case_name}" == "hold-expiry" ]]; then
  hold_id="$(jq -r '.context.holdId // empty' "${tmp_dir}/context.json")"
  if [[ -z "${hold_id}" ]]; then
    printf 'prepared context has no holdId for hold-expiry\n' >&2
    exit 2
  fi
  if ! node "${SCRIPT_DIR}/../fixtures/expire-hold.mjs" --fixture "${fixture}" --hold-id "${hold_id}" \
    --wait-seconds "${HOLD_EXPIRY_WAIT_SECONDS:-90}" \
    --mysql-env-file "${MYSQL_ENV_FILE}"; then
    printf '\nhold-expiry was not measured: start the BullMQ worker and rerun:\n' >&2
    printf '  yarn dev:bullmq-worker\n' >&2
    exit 2
  fi
  printf '\n'
fi

set +e
docker run --rm -i \
  --network host \
  --user "$(id -u):$(id -g)" \
  -v "${LOADTEST_DIR}:/lt" \
  -v "${result_dir}:/out" \
  --env-file "${tmp_dir}/run.env" \
  "${image}" run /lt/k6/booking-contention.js 2>&1 | tee "${result_dir}/console.log"
k6_status=${PIPESTATUS[0]}
set -e

printf '\nverifying database state...\n'
set +e
node "${SCRIPT_DIR}/../verify/verify-bookings.mjs" \
  --fixture "${fixture}" \
  --case "${case_name}" \
  --run-dir "${result_dir}" \
  --summary "${result_dir}/summary.json" \
  --context "${tmp_dir}/context.json" \
  --mysql-env-file "${MYSQL_ENV_FILE}"
verify_status=$?
set -e

finished="true"
final_status="failed"
note=""
if [[ ${k6_status} -eq 0 && ${verify_status} -eq 0 ]]; then
  final_status="completed"
else
  [[ ${k6_status} -ne 0 ]] && note="k6 exit ${k6_status}"
  [[ ${verify_status} -ne 0 ]] && note="${note:+${note}; }verification failed"
fi

# Correctness and performance verdicts stay separate: this suite requires
# verification.json, so a missing or failed reconciliation is never a pass.
node "${SCRIPT_DIR}/../analysis/run-verdict.mjs" --run-dir "${result_dir}" >/dev/null 2>&1 || {
  printf 'warning: verdict.json was not written\n' >&2
}

node "${SCRIPT_DIR}/run-record.mjs" finish --run-dir "${result_dir}" \
  --status "${final_status}" --exit-code "${k6_status}" --note "${note}" >/dev/null

printf '\nartifacts: %s/ (manifest.json, summary.json, verification.json, console.log)\n' "${result_dir}"
printf 'cleanup:   ./loadtest/scripts/fixtures/cleanup.sh --fixture %s --yes\n' "${fixture_rel}"

if [[ ${k6_status} -ne 0 ]]; then
  exit "${k6_status}"
fi
exit "${verify_status}"
