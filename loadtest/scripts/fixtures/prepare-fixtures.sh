#!/usr/bin/env bash
#
# Create an isolated contention fixture on the local stack: one hotel, one room,
# a stay window, and N verified Keycloak guest identities.
#
#   ./loadtest/scripts/fixtures/prepare-fixtures.sh --out loadtest/fixtures/generated/run.json
#   make loadtest-fixtures ROOMS=5 GUESTS=20
#
# Local only, on purpose: creating inventory or users in another environment
# needs an explicit strategy, not a guessed default. Admin credentials come from
# the environment or, on this machine, from the Keycloak container.
#
# The output file contains generated identity passwords. It is gitignored
# (loadtest/fixtures/generated/) and written with mode 0600.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOADTEST_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
REPO_ROOT="$(cd "${LOADTEST_DIR}/.." && pwd)"
MYSQL_ENV_FILE="${MYSQL_ENV_FILE:-server/.env.development}"

for arg in "$@"; do
  case "${arg}" in
    -h | --help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  esac
done

tmp_dir="$(mktemp -d)"
trap 'rm -rf "${tmp_dir}"' EXIT

# Resolve the local API/Keycloak URLs through the shared resolver so the fixture
# records exactly what the load test will talk to.
resolved="$(node "${SCRIPT_DIR}/../run/resolve-experiment.mjs" --local --smoke \
  --credentials-file "${tmp_dir}/credentials.json")"
api_base_url="$(jq -r '.config.target.baseUrl' <<<"${resolved}")"
keycloak_url="$(jq -r '.config.target.keycloakUrl' <<<"${resolved}")"
realm="$(jq -r '.realm' "${tmp_dir}/credentials.json")"
client_id="$(jq -r '.clientId' "${tmp_dir}/credentials.json")"

# Default output path when the caller did not choose one.
has_out="false"
for arg in "$@"; do
  case "${arg}" in
    --out | --out=*) has_out="true" ;;
  esac
done
extra=()
if [[ "${has_out}" != "true" ]]; then
  mkdir -p "${LOADTEST_DIR}/fixtures/generated"
  extra+=(--out "${LOADTEST_DIR}/fixtures/generated/contention-$(date -u +%Y%m%dT%H%M%SZ).json")
fi

exec node "${SCRIPT_DIR}/prepare-fixtures.mjs" "$@" "${extra[@]}" \
  --api-base-url "${api_base_url}" \
  --keycloak-url "${keycloak_url}" \
  --realm "${realm}" \
  --client-id "${client_id}" \
  --audience "${KEYCLOAK_AUDIENCE:-travelnest-web}" \
  --mysql-env-file "${MYSQL_ENV_FILE}"
