#!/usr/bin/env bash
#
# Render deploy/bootstrap/cloud-init.yaml with the pinned versions from
# deploy/versions.env and write the result to stdout.
#
# The template stays in Git; the rendered file is ephemeral and must never
# contain secrets (Hetzner user-data is readable through the API/console).
#
# Usage:
#   ./render-cloud-init.sh [TEMPLATE]
#
#   TEMPLATE  Defaults to deploy/bootstrap/cloud-init.yaml.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

# shellcheck source=../versions.env
source "$ROOT/deploy/versions.env"

TEMPLATE="${1:-$SCRIPT_DIR/cloud-init.yaml}"
[[ -f "$TEMPLATE" ]] || { echo "ERROR: template not found: $TEMPLATE" >&2; exit 1; }

sed \
  -e "s|__K3S_VERSION__|${K3S_VERSION}|g" \
  -e "s|__HELM_VERSION__|${HELM_VERSION}|g" \
  "$TEMPLATE"
