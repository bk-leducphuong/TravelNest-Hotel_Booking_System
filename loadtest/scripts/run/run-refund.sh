#!/usr/bin/env bash
#
# Paid cancellation/refund suite.
#
#   ./loadtest/scripts/run/run-refund.sh --target local \
#     --fixture loadtest/fixtures/generated/financial-<id>.json
#
# Preconditions (checked, never guessed):
#   - an isolated local financial fixture created by prepare-financial-fixtures.mjs
#   - the API/worker pointed at the lab provider simulator, with webhooks enabled
#   - a guest token, or LOADTEST_USERNAME + LOADTEST_PASSWORD
#
# Artifacts: manifest.json, summary.json, verification.json, analysis.json,
# verdict.json, console.log. Exit is 0 only when k6 and independent financial
# verification both pass.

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

tmp_dir="$(mktemp -d)"
creds_file="${tmp_dir}/credentials.json"
trap 'rm -rf "${tmp_dir}"' EXIT

resolved="$(node "${SCRIPT_DIR}/resolve-experiment.mjs" "$@" --suite refund --provider-mode simulator --credentials-file "${creds_file}")"
jqget() { jq -r "$1" <<<"${resolved}"; }
creds() { jq -r "$1" <"${creds_file}"; }

if [[ "$(jqget '.config.dryRun')" == "true" ]]; then
  node "${SCRIPT_DIR}/resolve-experiment.mjs" --describe "$@" --suite refund --provider-mode simulator
  fixture_rel="$(jqget '.config.fixture')"
  if [[ -n "${fixture_rel}" && -f "${REPO_ROOT}/${fixture_rel}" ]]; then
    node -e '
      const { readFileSync } = require("node:fs");
      const fixture = JSON.parse(readFileSync(process.argv[1], "utf8"));
      console.log(`\nfinancial fixture: ${fixture.bookings?.length ?? 0} confirmed booking(s)`);
      console.log(`  provider: ${fixture.provider?.baseUrl ?? "unknown"}`);
      console.log(`  journal:  ${fixture.provider?.journalPath ?? "unknown"}`);
    ' "${REPO_ROOT}/${fixture_rel}"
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
generator="$(jqget '.config.generator.name')"
fixture_rel="$(jqget '.config.fixture')"
base_url="$(jqget '.config.target.baseUrl')"
keycloak_url="$(creds '.keycloakUrl')"
username="$(creds '.username')"
password="$(creds '.password')"
realm="$(creds '.realm')"
client_id="$(creds '.clientId')"
bypass_token="$(creds '.bypassToken')"
auth_token="$(creds '.authToken')"

if [[ "${generator}" != "local" ]]; then
  printf 'refund fixtures and the provider simulator are local-stack only; run without --remote\n' >&2
  exit 2
fi
if [[ "${target}" != "local" ]]; then
  printf 'the refund suite is lab-only and requires --target local (provider simulator)\n' >&2
  exit 2
fi

if [[ "${fixture_rel}" = /* ]]; then
  fixture="${fixture_rel}"
else
  fixture="${REPO_ROOT}/${fixture_rel}"
fi
[[ -f "${fixture}" ]] || {
  printf 'financial fixture not found: %s\n' "${fixture}" >&2
  printf 'create one with: node loadtest/scripts/fixtures/prepare-financial-fixtures.mjs ...\n' >&2
  exit 2
}

node --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { pathToFileURL } from "node:url";
  const { validateFinancialFixture } = await import(pathToFileURL(process.argv[1]).href);
  const fixture = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const result = validateFinancialFixture(fixture);
  if (!result.ok) {
    for (const entry of result.errors) console.error(`  - ${entry.message}`);
    process.exit(2);
  }
  if (result.fixture.bookings.length === 0) {
    console.error("financial fixture has no confirmed bookings");
    process.exit(2);
  }
' "${REPO_ROOT}/loadtest/lib/fixtures/financial-fixture.mjs" "${fixture}" || exit 2

if [[ -z "${auth_token}" ]]; then
  if [[ -z "${password}" || -z "${username}" ]]; then
    printf 'refund mode needs a guest token: set AUTH_TOKEN or LOADTEST_USERNAME/PASSWORD\n' >&2
    exit 2
  fi
  printf 'minting a guest token for %s...\n' "${username}"
  auth_token="$(
    KEYCLOAK_URL="${keycloak_url}" KEYCLOAK_REALM="${realm}" CLIENT_ID="${client_id}" \
      LOADTEST_USERNAME="${username}" LOADTEST_PASSWORD="${password}" \
      "${SCRIPT_DIR}/../infra/get-token.sh"
  )"
fi

bookings="$(jq -r '.bookings | length' "${fixture}")"
if [[ "${bookings}" -lt 1 ]]; then
  printf 'financial fixture has no confirmed bookings: %s\n' "${fixture}" >&2
  exit 2
fi

preflight="$(jqget '.config.preflight')"
if [[ "${preflight}" == "true" ]]; then
  printf 'preflight: checking %s for rate limiting... ' "${base_url}"
  curl_args=(-s -D - -o /dev/null --max-time 10)
  if [[ -n "${bypass_token}" ]]; then
    curl_args+=(-H "X-Load-Test-Token: ${bypass_token}")
  fi
  if ! headers="$(curl "${curl_args[@]}" "${base_url}/api/v1/search/destinations/trending?limit=4" 2>&1)"; then
    printf 'unreachable\n' >&2
    printf 'cannot reach %s; start the target or pass --no-preflight\n' "${base_url}" >&2
    exit 1
  fi
  if grep -qi '^ratelimit-limit' <<<"${headers}"; then
    printf 'throttled\n' >&2
    printf 'the target still applies the rate limiter to this client; fix BYPASS_TOKEN\n' >&2
    exit 1
  fi
  printf 'ok\n'
fi

mkdir -p "${result_dir}"
printf '%s' "${resolved}" | jq -c '.config' |
  node "${SCRIPT_DIR}/run-record.mjs" begin --run-dir "${result_dir}" --config - \
    --cache-policy "${CACHE_POLICY:-unknown}" >/dev/null
node "${SCRIPT_DIR}/run-record.mjs" update --run-dir "${result_dir}" --patch-json "$(
  jq -nc --arg fixture "$(jq -r '.runId' "${fixture}")" --argjson bookings "${bookings}" \
    '{refund: {fixtureRunId: $fixture, bookings: $bookings}, verification: {required: true}}'
)" >/dev/null

env_file="${tmp_dir}/run.env"
jq -j '.k6Env | to_entries[] | "\(.key)=\(.value)\n"' <<<"${resolved}" >"${env_file}"
{
  printf 'RESULT_DIR=/out\n'
  printf 'FIXTURE_JSON=%s\n' "$(jq -c . "${fixture}")"
  printf 'REFUND_ITERATIONS=%s\n' "${bookings}"
} >>"${env_file}"
chmod 600 "${env_file}"

export BYPASS_TOKEN="${bypass_token}"
export AUTH_TOKEN="${auth_token}"
docker_args=(
  run --rm -i
  --network host
  --user "$(id -u):$(id -g)"
  -v "${LOADTEST_DIR}:/lt"
  -v "${result_dir}:/out"
  --env-file "${env_file}"
)
if [[ -n "${DOCKER_CPUSET:-}" ]]; then docker_args+=(--cpuset-cpus "${DOCKER_CPUSET}"); fi
if [[ -n "${bypass_token}" ]]; then docker_args+=(-e BYPASS_TOKEN); fi
docker_args+=(-e AUTH_TOKEN)
docker_args+=("${image}" run /lt/k6/cancellation-refund.js)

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

printf 'refund: %s booking(s) against %s\n' "${bookings}" "${base_url}"
printf 'fixture: %s\n\n' "${fixture}"

set +e
docker "${docker_args[@]}" 2>&1 | tee "${result_dir}/console.log"
k6_status=${PIPESTATUS[0]}
set -e

node "${SCRIPT_DIR}/../analysis/extract-phases.mjs" --console "${result_dir}/console.log" \
  --out "${result_dir}/phases.json" >/dev/null || true

printf '\nverifying refunds, ledger and provider journal...\n'
set +e
node "${SCRIPT_DIR}/../verify/verify-refunds.mjs" \
  --run-dir "${result_dir}" \
  --fixture "${fixture}" \
  --mysql-env-file "${MYSQL_ENV_FILE}"
verify_status=$?
set -e

finished="true"
node "${SCRIPT_DIR}/run-record.mjs" finish --run-dir "${result_dir}" \
  --status "$([[ ${k6_status} -eq 0 && ${verify_status} -eq 0 ]] && echo completed || echo failed)" \
  --exit-code "${k6_status}" >/dev/null

node "${SCRIPT_DIR}/../analysis/analyze-run.mjs" --run-dir "${result_dir}" >/dev/null 2>&1 || {
  printf 'warning: analysis.json was not written\n' >&2
}
node "${SCRIPT_DIR}/../analysis/run-verdict.mjs" --run-dir "${result_dir}" >/dev/null 2>&1 || {
  printf 'warning: verdict.json was not written\n' >&2
}

printf '\nartifacts: %s/ (manifest.json, summary.json, verification.json, console.log)\n' "${result_dir}"
printf 'cleanup:   ./loadtest/scripts/fixtures/cleanup.sh --fixture %s --yes\n' "${fixture_rel}"

if [[ ${k6_status} -ne 0 ]]; then exit "${k6_status}"; fi
exit "${verify_status}"
