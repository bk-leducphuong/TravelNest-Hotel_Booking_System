#!/usr/bin/env bash
#
# Render every PROD secret.template.yaml with values from deploy/k8s/.env.prod
# and write a SOPS-encrypted secret.enc.yaml next to it.
#
# Local templates (deploy/k8s/local/** and **/overlays/local/**) are sealed by
# seal-local-secrets.sh from .env.local and are deliberately excluded here so
# the two environments can never overwrite each other's encrypted files.
#
# The encrypted files are safe to commit (public repo). Argo CD decrypts them
# at sync time through the KSOPS plugin + the sops-age cluster Secret.
#
# Usage:
#   ./seal-prod-secrets.sh [--check] [ENV_FILE]
#
#   --check   Resolve every template and report missing/empty variables without
#             encrypting or writing anything. Needs only envsubst: no age key and
#             no sops. Exits 1 if any template references a missing variable.
#   ENV_FILE  Defaults to deploy/k8s/.env.prod.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
KEY_FILE="$ROOT/deploy/k8s/.age/keys.txt"

MODE="seal"
ENV_FILE=""

usage() {
  cat <<'EOF'
Seal (or check) the TravelNest prod secrets with SOPS + age.

Usage:
  ./seal-prod-secrets.sh [--check] [ENV_FILE]

Options:
  --check    Validate templates against ENV_FILE and exit; writes nothing.
             Does not need the age key or the sops binary.
  -h, --help Show this help.

Arguments:
  ENV_FILE   Plaintext values file. Default: deploy/k8s/.env.prod
EOF
}

for arg in "$@"; do
  case "$arg" in
    --check) MODE="check" ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "ERROR: unknown option: $arg" >&2; usage >&2; exit 2 ;;
    *)
      if [[ -n "$ENV_FILE" ]]; then
        echo "ERROR: more than one ENV_FILE argument: $ENV_FILE and $arg" >&2
        exit 2
      fi
      ENV_FILE="$arg"
      ;;
  esac
done
ENV_FILE="${ENV_FILE:-$ROOT/deploy/k8s/.env.prod}"

if [[ "$MODE" == "seal" ]]; then
  for bin in sops age-keygen envsubst; do
    if ! command -v "$bin" >/dev/null 2>&1; then
      echo "ERROR: '$bin' not found. sops: https://github.com/getsops/sops/releases, age: https://github.com/FiloSottile/age#installation, envsubst: apt install gettext-base" >&2
      exit 1
    fi
  done
else
  if ! command -v envsubst >/dev/null 2>&1; then
    echo "ERROR: 'envsubst' not found (apt install gettext-base)." >&2
    exit 1
  fi
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: env file not found: $ENV_FILE" >&2
  echo "Copy deploy/k8s/.env.prod.example and fill it in." >&2
  exit 1
fi

if [[ "$MODE" == "seal" && ! -f "$KEY_FILE" ]]; then
  echo "ERROR: age key not found: $KEY_FILE" >&2
  echo "Run deploy/scripts/secrets/init-age-key.sh first." >&2
  exit 1
fi

# sops matches creation rules against the *input* file path. The rendered file
# lives in a temp dir, so hand sops an explicit catch-all config instead of
# relying on the repo-root .sops.yaml (which is kept for manual/editor use).
SOPS_CONFIG=""
cleanup() {
  if [[ -n "$SOPS_CONFIG" ]]; then
    rm -f "$SOPS_CONFIG"
  fi
  return 0
}
trap cleanup EXIT

if [[ "$MODE" == "seal" ]]; then
  PUBLIC_KEY="$(age-keygen -y "$KEY_FILE")"
  SOPS_CONFIG="$(mktemp)"
  cat > "$SOPS_CONFIG" <<EOF
creation_rules:
  - path_regex: '.'
    encrypted_regex: '^(data|stringData)\$'
    age: $PUBLIC_KEY
EOF
fi

# Load the plaintext values into the environment without shell evaluation, so
# values containing spaces or special characters (e.g. a PEM) survive intact.
while IFS= read -r line || [[ -n "$line" ]]; do
  [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
  [[ "$line" != *=* ]] && continue
  key="${line%%=*}"
  value="${line#*=}"
  # trim surrounding whitespace and one layer of optional quotes
  key="${key#"${key%%[![:space:]]*}"}"; key="${key%"${key##*[![:space:]]}"}"
  value="${value#"${value%%[![:space:]]*}"}"; value="${value%"${value##*[![:space:]]}"}"
  value="${value%\"}"; value="${value#\"}"
  value="${value%\'}"; value="${value#\'}"
  export "$key=$value"
done < "$ENV_FILE"

fail=0
checked=0
while IFS= read -r template; do
  dir="$(dirname "$template")"
  enc="$dir/secret.enc.yaml"
  rel="${template#"$ROOT"/}"
  checked=$((checked + 1))

  # Collect the ${VARS} this template needs.
  mapfile -t vars < <(grep -oE '\$\{[A-Za-z0-9_]+\}' "$template" | tr -d '${}' | sort -u)

  missing=()
  empty=()
  for v in "${vars[@]}"; do
    if [[ -z "${!v+x}" ]]; then
      missing+=("$v")
    elif [[ -z "${!v}" ]]; then
      empty+=("$v")
    fi
  done
  if (( ${#missing[@]} )); then
    echo "ERROR: $rel references variables missing from $ENV_FILE: ${missing[*]}" >&2
    fail=1
    continue
  fi
  if (( ${#empty[@]} )); then
    echo "WARNING: $rel has empty values for: ${empty[*]}" >&2
    echo "         Kubernetes drops empty stringData keys, which makes Argo CD report the Secret as permanently OutOfSync." >&2
  fi

  # Substitute only the variables this template declares, so values containing
  # '$' are never re-expanded.
  subst_list="$(printf '${%s} ' "${vars[@]}")"
  rendered="$(mktemp)"
  envsubst "$subst_list" < "$template" > "$rendered"

  if grep -qE '\$\{[A-Za-z0-9_]+\}' "$rendered"; then
    echo "ERROR: unresolved placeholders remain after rendering $rel" >&2
    rm -f "$rendered"
    fail=1
    continue
  fi

  if [[ "$MODE" == "check" ]]; then
    rm -f "$rendered"
    echo "OK: $rel"
    continue
  fi

  tmp_enc="$(mktemp)"
  if sops --encrypt --config "$SOPS_CONFIG" \
    --input-type yaml --output-type yaml \
    "$rendered" > "$tmp_enc"; then
    mv "$tmp_enc" "$enc"
    echo "sealed $enc"
  else
    rm -f "$tmp_enc"
    echo "ERROR: sops failed to encrypt $rel" >&2
    fail=1
  fi
  rm -f "$rendered"
done < <(find "$ROOT/deploy/k8s" -name secret.template.yaml | grep -vE "($ROOT/deploy/k8s/local/|/overlays/local/)" | sort)

if (( fail )); then
  if [[ "$MODE" == "check" ]]; then
    echo "Secret template check FAILED. Nothing was written." >&2
  else
    echo "One or more templates failed. Nothing was partially written for those." >&2
  fi
  exit 1
fi

echo
if [[ "$MODE" == "check" ]]; then
  echo "All $checked prod secret templates are satisfied by $ENV_FILE."
else
  echo "Sealed $checked prod secret templates."
  echo "Done. Commit the generated secret.enc.yaml files."
  echo "Verify locally with: sops --decrypt <file>"
fi
