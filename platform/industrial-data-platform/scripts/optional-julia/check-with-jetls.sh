#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  printf 'Usage: check-with-jetls.sh TRUSTED_JETLS_CHECKOUT TRUSTED_JULIA_PROJECT\n' >&2
  exit 2
fi
jetls_checkout="$1"
target_project="$2"
julia_executable="${ORPHIC_JULIA_EXECUTABLE:-julia}"
[[ -f "${jetls_checkout}/Project.toml" && -f "${target_project}/Project.toml" ]] || {
  printf 'Both paths must name explicit trusted projects with Project.toml.\n' >&2
  exit 2
}
command -v "${julia_executable}" >/dev/null || {
  printf 'Julia is unavailable; no diagnostic qualification was performed.\n' >&2
  exit 3
}
version_text="$("${julia_executable}" --startup-file=no --history-file=no --version)"
if [[ ! "${version_text}" =~ ^julia\ version\ 1\.([0-9]+)\.([0-9]+)$ ]]; then
  printf 'Unrecognized or prerelease Julia runtime; use an explicitly qualified stable runtime.\n' >&2
  exit 3
fi
minor="${BASH_REMATCH[1]}"
patch="${BASH_REMATCH[2]}"
if (( minor < 12 || minor > 14 || (minor == 12 && patch < 2) )); then
  printf 'The supplied JETLS supports stable Julia 1.12.2 through 1.14; no check performed.\n' >&2
  exit 3
fi
# JETLS may load/analyze code, run macros and resolve dependencies from the chosen
# trusted projects. It is developer tooling, never an untrusted-code sandbox.
exec "${julia_executable}" --startup-file=no --history-file=no \
  --project="${jetls_checkout}" -m JETLS check \
  --root="${target_project}" --show-severity=warn "${target_project}"
