#!/usr/bin/env bash
#
# Delete everything the load-test suites created.
#
#   ./loadtest/scripts/fixtures/cleanup.sh                    # production rows (via ssh hetzner)
#   ./loadtest/scripts/fixtures/cleanup.sh --local            # the docker MySQL on this machine
#   ./loadtest/scripts/fixtures/cleanup.sh --fixture FILE     # preview one contention fixture
#   ./loadtest/scripts/fixtures/cleanup.sh --fixture FILE --yes   # delete it
#
# The legacy marker-based cleanup (funnel) is safe to re-run. Fixture cleanup is
# scoped to one hotel id and refuses to run when the hotel name does not carry the
# fixture marker. Prometheus counters are untouched, so dashboard history stays.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SQL="${SCRIPT_DIR}/cleanup-bookings.sql"

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; }

LOCAL="false"
FIXTURE=""
YES="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --local) LOCAL="true"; shift ;;
    --fixture) FIXTURE="${2:-}"; shift 2 ;;
    --yes) YES="true"; shift ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown option: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ -n "${FIXTURE}" ]]; then
  [[ -f "${FIXTURE}" ]] || { printf 'fixture not found: %s\n' "${FIXTURE}" >&2; exit 2; }
  args=(--fixture "${FIXTURE}")
  if [[ "${YES}" == "true" ]]; then args+=(--yes); fi
  if [[ "${LOCAL}" == "true" ]]; then args+=(--mysql-env-file server/.env.development); fi
  exec node "${SCRIPT_DIR}/cleanup-fixture.mjs" "${args[@]}"
fi

[[ -f "${SQL}" ]] || { printf 'missing %s\n' "${SQL}" >&2; exit 1; }

if [[ "${LOCAL}" == "true" ]]; then
  printf 'cleaning load-test rows out of the local MySQL...\n'
  docker exec -i travelnest-mysql \
    sh -c 'mysql -u root -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE" -t' <"${SQL}" 2>&1 |
    grep -vE '^mysql: \[Warning\]'
else
  printf 'cleaning load-test rows out of production...\n'
  scp -q "${SQL}" hetzner:/tmp/loadtest-cleanup.sql
  ssh hetzner "sudo kubectl exec -i -n travelnest mysql-0 -- sh -c 'mysql -u root -p\"\$MYSQL_ROOT_PASSWORD\" \"\$MYSQL_DATABASE\" -t' < /tmp/loadtest-cleanup.sql 2>&1 | grep -vE '^mysql: \\[Warning\\]'; rm -f /tmp/loadtest-cleanup.sql"
fi
