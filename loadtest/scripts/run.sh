#!/usr/bin/env bash
#
# One command to run a load test locally. Resolves and validates the target, the
# profile, the rate-limiter exemption and (for the funnel) a guest token, writes
# a manifest, runs k6 in Docker, and keeps a per-run artifact directory.
#
#   ./loadtest/scripts/run.sh                    baseline read path, prod (legacy default)
#   ./loadtest/scripts/run.sh --local            baseline against localhost:3000
#   ./loadtest/scripts/run.sh --smoke            read path, 20 s plumbing check
#   ./loadtest/scripts/run.sh --funnel           booking funnel (no payment)
#   ./loadtest/scripts/run.sh --funnel --pay     funnel + Stripe test payment
#   ./loadtest/scripts/run.sh --remote           run from an ephemeral Hetzner VM
#   ./loadtest/scripts/run.sh --target local --profile capacity --rate 20 --duration 10m
#   ./loadtest/scripts/run.sh --target local --profile capacity --rate 20 --dry-run
#
# Configuration precedence: flags > exported environment > .env.<target> >
# .env > defaults. The resolver (`scripts/run/resolve-experiment.mjs`) implements it;
# this script only consumes its JSON, so `make X=1` and `run.sh --x 1` agree.
#
# Exit status is k6's: 0 pass, 99 failed threshold, 108 aborted. It is preserved
# even though the output is teed into console.log.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOADTEST_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

for arg in "$@"; do
  case "${arg}" in
    -h | --help) exec node "${SCRIPT_DIR}/run/resolve-experiment.mjs" --help ;;
  esac
done

jqget() { jq -r "$1" <<<"${resolved}"; }

# Secrets go to a 0600 file, never to stdout. Both are removed on exit.
tmp_dir="$(mktemp -d)"
creds_file="${tmp_dir}/credentials.json"
trap 'rm -rf "${tmp_dir}"' EXIT

# Resolve + validate before anything touches the network. A failure here exits 2.
resolved="$(node "${SCRIPT_DIR}/run/resolve-experiment.mjs" "$@" --credentials-file "${creds_file}")"

if [[ "$(jqget '.config.dryRun')" == "true" ]]; then
  node "${SCRIPT_DIR}/run/resolve-experiment.mjs" --describe "$@"
  exit 0
fi

# The resolver returns warnings in the JSON; print them once, here.
while IFS= read -r warning; do
  if [[ -n "${warning}" ]]; then printf 'warning: %s\n' "${warning}" >&2; fi
done < <(jq -r '.warnings[]?.message' <<<"${resolved}")

result_dir="$(jqget '.config.paths.runDir')"
suite="$(jqget '.config.suite.name')"
profile="$(jqget '.config.profile')"
target="$(jqget '.config.target.name')"
base_url="$(jqget '.config.target.baseUrl')"
generator="$(jqget '.config.generator.name')"
image="$(jqget '.config.k6.image')"
script="$(jqget '.config.suite.script')"
preflight="$(jqget '.config.preflight')"
pay="$(jqget '.config.payment.enabled')"

# Secrets: read from the 0600 credentials file into variables, never printed.
creds() { jq -r "$1" <"${creds_file}"; }

bypass_token="$(creds '.bypassToken')"
auth_token="$(creds '.authToken')"
stripe_key="$(creds '.stripeKey')"
username="$(creds '.username')"
password="$(creds '.password')"
realm="$(creds '.realm')"
client_id="$(creds '.clientId')"
keycloak_url="$(creds '.keycloakUrl')"

# Remote runs own their own manifest (they know the generator details) and reuse
# the resolved configuration through the same resolver.
if [[ "${suite}" == "contention" ]]; then
  exec "${SCRIPT_DIR}/run/run-contention.sh" "$@"
fi

if [[ "${suite}" == "refund" ]]; then
  exec "${SCRIPT_DIR}/run/run-refund.sh" "$@"
fi

if [[ "${generator}" == "hetzner" ]]; then
  exec "${SCRIPT_DIR}/infra/run-on-hetzner.sh" "$@"
fi

if [[ "${suite}" == "funnel" ]]; then
  if [[ -z "${auth_token}" ]]; then
    if [[ -z "${password}" ]]; then
      printf 'funnel mode needs a guest: copy loadtest/.env.example to loadtest/.env\n' >&2
      printf 'and set LOADTEST_PASSWORD, or export AUTH_TOKEN yourself.\n' >&2
      exit 2
    fi
    printf 'minting a guest token for %s...\n' "${username}"
    auth_token="$(
      KEYCLOAK_URL="${keycloak_url}" KEYCLOAK_REALM="${realm}" CLIENT_ID="${client_id}" \
        LOADTEST_USERNAME="${username}" LOADTEST_PASSWORD="${password}" \
        "${SCRIPT_DIR}/infra/get-token.sh"
    )"
  fi
fi

if [[ "${pay}" == "true" ]]; then
  if [[ -z "${stripe_key}" ]]; then
    printf -- '--pay needs STRIPE_SECRET_KEY (test mode) in loadtest/.env, the environment,\n' >&2
    printf 'or deploy/k8s/.env.prod (prod target only).\n' >&2
    exit 2
  fi
  [[ "${stripe_key}" == sk_test_* ]] || {
    printf 'refusing --pay with a non-test Stripe key\n' >&2
    exit 2
  }
fi

if [[ "${preflight}" == "true" ]]; then
  printf 'preflight: checking %s for rate limiting... ' "${base_url}"
  curl_args=(-s -D - -o /dev/null --max-time 10)
  host_resolve="$(jqget '.config.target.network.resolve // empty')"
  if [[ -n "${host_resolve}" ]]; then
    curl_args+=(--resolve "${host_resolve}")
  fi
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
    printf 'the target still applies the rate limiter to this client.\n' >&2
    printf 'Fix BYPASS_TOKEN / RATE_LIMIT_ALLOWLIST, or pass --no-preflight.\n' >&2
    exit 1
  fi
  printf 'ok\n'
fi

mkdir -p "${result_dir}"
record_args=(begin --run-dir "${result_dir}" --config - --cache-policy "${CACHE_POLICY:-unknown}")
if [[ -n "${LOADTEST_GENERATOR_JSON:-}" ]]; then
  record_args+=(--generator-json "${LOADTEST_GENERATOR_JSON}")
fi
printf '%s' "${resolved}" | jq -c '.config' |
  node "${SCRIPT_DIR}/run/run-record.mjs" "${record_args[@]}" >/dev/null

# Verified deployment state (replicas, limits, image digest, git SHA) for scaling
# comparisons: DEPLOYMENT_JSON='{"verified":true,"replicas":1,...}'.
if [[ -n "${DEPLOYMENT_JSON:-}" ]]; then
  if ! jq -e . >/dev/null 2>&1 <<<"${DEPLOYMENT_JSON}"; then
    printf 'DEPLOYMENT_JSON is not valid JSON\n' >&2
    exit 2
  fi
  node "${SCRIPT_DIR}/run/run-record.mjs" update --run-dir "${result_dir}" \
    --patch-json "{\"deployment\": ${DEPLOYMENT_JSON}}" >/dev/null
fi

# Observed environment for the diagnostic artifact: replicas, limits, probes,
# pool budgets and node shape, captured before k6 starts. Opt-in because it
# needs kubectl. A capture failure is recorded inside environment.json (status
# "unavailable") and never aborts the run; missing telemetry must not look like
# a zero-usage environment.
if [[ "${LOADTEST_CAPTURE_ENV:-0}" == "1" ]]; then
  capture_args=(
    --out "${result_dir}/environment.json"
    --namespace "${LOADTEST_NAMESPACE:-travelnest}"
    --timeout-ms "${LOADTEST_CAPTURE_TIMEOUT_MS:-15000}"
  )
  if [[ -n "${DEPLOYMENT_JSON:-}" ]]; then
    capture_args+=(--declared "${DEPLOYMENT_JSON}")
  fi
  if [[ -n "${LOADTEST_GENERATOR_JSON:-}" ]]; then
    capture_args+=(--generator "${LOADTEST_GENERATOR_JSON}")
  fi
  if [[ -n "${LOADTEST_TELEMETRY_JSON:-}" ]]; then
    capture_args+=(--telemetry "${LOADTEST_TELEMETRY_JSON}")
  fi
  if node "${SCRIPT_DIR}/telemetry/capture-environment.mjs" "${capture_args[@]}"; then
    :
  else
    printf 'warning: environment capture failed; the run continues without it\n' >&2
  fi
fi

printf 'running: %s/%s against %s (%s)\n' "${suite}" "${profile}" "${target}" "${base_url}"
printf 'artifacts: %s/\n\n' "${result_dir}"

env_file="${tmp_dir}/run.env"

# --env-file keeps values out of argv (and therefore out of `ps`) while still
# passing spaces correctly. Secrets are forwarded by name instead.
jq -j '.k6Env | to_entries[] | "\(.key)=\(.value)\n"' <<<"${resolved}" >"${env_file}"
printf 'RESULT_DIR=/out\n' >>"${env_file}"
chmod 600 "${env_file}"

export BYPASS_TOKEN="${bypass_token}"
export AUTH_TOKEN="${auth_token}"
export STRIPE_SECRET_KEY="${stripe_key}"

k6_container="tn-k6-$$"
docker_args=(
  run --rm -i
  --name "${k6_container}"
  --network host
  --user "$(id -u):$(id -g)"
  -v "${LOADTEST_DIR}:/lt"
  -v "${result_dir}:/out"
  --env-file "${env_file}"
)
if [[ -n "${DOCKER_CPUSET:-}" ]]; then
  docker_args+=(--cpuset-cpus "${DOCKER_CPUSET}")
fi
if [[ -n "${bypass_token}" ]]; then docker_args+=(-e BYPASS_TOKEN); fi
if [[ -n "${auth_token}" ]]; then docker_args+=(-e AUTH_TOKEN); fi
if [[ "${pay}" == "true" ]]; then docker_args+=(-e STRIPE_SECRET_KEY); fi
docker_args+=("${image}" run "/lt/k6/${script}")

finished="false"
cleanup() {
  local status=$?
  set +e
  if [[ "${finished}" != "true" ]]; then
    local outcome="failed"
    [[ ${status} -eq 130 || ${status} -eq 143 ]] && outcome="interrupted"
    [[ ${status} -eq 2 ]] && outcome="aborted"
    node "${SCRIPT_DIR}/run/run-record.mjs" finish --run-dir "${result_dir}" \
      --status "${outcome}" --exit-code "${status}" >/dev/null
  fi
  rm -rf "${tmp_dir}"
  exit "${status}"
}
trap cleanup EXIT
# Run the EXIT trap on Ctrl-C too, so an interrupted run records its status.
trap 'exit 130' INT TERM

# Bounded generator sampler: k6's CPU/memory and host load, so a
# dropped-iteration run can be attributed to the app or to a starved generator.
generator_sampler_pid=""
generator_sampler_stop="${tmp_dir}/generator.stop"
if [[ "${LOADTEST_GENERATOR_SAMPLE:-0}" == "1" ]]; then
  bash "${SCRIPT_DIR}/telemetry/generator-sampler.sh" --out "${result_dir}/generator.jsonl" \
    --container "${k6_container}" --interval "${LOADTEST_GENERATOR_INTERVAL:-2}" \
    --stop-file "${generator_sampler_stop}" >/dev/null 2>&1 &
  generator_sampler_pid=$!
fi

set +e
docker "${docker_args[@]}" 2>&1 | tee "${result_dir}/console.log"
status=${PIPESTATUS[0]}
set -e

# Phase markers (soak/spike/recovery) become a first-class artifact. Profiles
# without markers simply produce an empty list.
node "${SCRIPT_DIR}/analysis/extract-phases.mjs" --console "${result_dir}/console.log" \
  --out "${result_dir}/phases.json" >/dev/null || true

if [[ -n "${generator_sampler_pid}" ]]; then
  touch "${generator_sampler_stop}" 2>/dev/null || true
  wait "${generator_sampler_pid}" 2>/dev/null || true
fi
if [[ -f "${result_dir}/generator.jsonl" ]]; then
  LOADTEST_TELEMETRY_JSONL="${LOADTEST_TELEMETRY_JSONL:-} ${result_dir}/generator.jsonl"
fi

# Optional telemetry: collector files are copied into `telemetry/` and
# summarized inside the run window. Paths are space-separated; no path may
# contain a space.
if [[ -n "${LOADTEST_TELEMETRY_JSONL:-}" ]]; then
  read -r -a telemetry_files <<<"${LOADTEST_TELEMETRY_JSONL}"
  if node "${SCRIPT_DIR}/telemetry/attach-telemetry.mjs" --run-dir "${result_dir}" \
    "${telemetry_files[@]}" >/dev/null; then
    :
  else
    printf 'warning: telemetry was not attached\n' >&2
  fi
fi

# Close the manifest window first so the analysis can use finishedAt; the
# artifact updates below only add links and never change the status.
finished="true"
node "${SCRIPT_DIR}/run/run-record.mjs" finish --run-dir "${result_dir}" \
  --status "$([[ ${status} -eq 0 ]] && echo completed || echo failed)" \
  --exit-code "${status}" >/dev/null

# Derived evidence: steady-state window, per-interval API series, repeat
# statistics and recovery timing. Missing inputs are recorded as unavailable;
# this never changes the k6 exit status.
node "${SCRIPT_DIR}/analysis/analyze-run.mjs" --run-dir "${result_dir}" >/dev/null 2>&1 || {
  printf 'warning: analysis.json was not written\n' >&2
}

# Separated verdicts: performance from the normalized summary, correctness from
# verification.json, environment from environment.json, evidence from the
# telemetry status. Missing artifacts are classified, and a failure here never
# changes the k6 exit status.
node "${SCRIPT_DIR}/analysis/run-verdict.mjs" --run-dir "${result_dir}" >/dev/null 2>&1 || {
  printf 'warning: verdict.json was not written\n' >&2
}

printf '\nartifacts: %s/ (summary.json, manifest.json, console.log)\n' "${result_dir}"
exit "${status}"
