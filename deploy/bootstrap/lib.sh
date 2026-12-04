#!/usr/bin/env bash
# Shared helpers for the deploy/bootstrap scripts. This file is sourced, not
# executed: it assumes `set -euo pipefail` is already active in the caller.
# shellcheck shell=bash

log() {
  printf '\033[1;34m==>\033[0m %s\n' "$*"
}

warn() {
  printf '\033[1;33mWARN:\033[0m %s\n' "$*" >&2
}

die() {
  printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "'$1' not found on PATH"
}

# require_env NAME — fail with a useful message when a required variable is
# unset or empty.
require_env() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    die "$name is required (set it in the environment or pass it to make)"
  fi
}

# repo_slug — owner/repo parsed from the origin remote, e.g.
# bk-leducphuong/TravelNest-Hotel_Booking_System.
repo_slug() {
  local url slug
  url="$(git -C "${ROOT}" remote get-url origin 2>/dev/null || true)"
  slug="$(printf '%s' "$url" |
    sed -E 's#^git@github\.com:##; s#^https://github\.com/##; s#^ssh://git@github\.com/##; s#\.git$##')"
  if [[ "$slug" != */* ]]; then
    die "cannot derive owner/repo from origin ($url); set REPO_SLUG"
  fi
  printf '%s' "$slug"
}

# ssh_run TARGET COMMAND — run a command on the host with BatchMode, so a
# missing key fails immediately instead of prompting.
ssh_run() {
  local target="$1"
  shift
  ssh -o BatchMode=yes \
    -o StrictHostKeyChecking=accept-new \
    -o ConnectTimeout=10 \
    "$target" "$@"
}

# ssh_target USER HOST — the user@host string used by the scripts.
ssh_target() {
  printf '%s@%s' "$1" "$2"
}

# usage_from_header FILE — print the leading comment block as help text, so
# `--help` cannot drift from the header as the script grows.
usage_from_header() {
  awk 'NR == 1 { next }
       /^#/ { sub(/^# ?/, ""); print; next }
       { exit }' "$1"
}
