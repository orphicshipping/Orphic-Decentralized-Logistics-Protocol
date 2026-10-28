#!/usr/bin/env bash
# Sourced by maintenance entrypoints; no caller-supplied Compose selector is used.
: "${PILOT_COMPOSE_PROJECT:?set an explicit local PILOT_COMPOSE_PROJECT}"
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
docker() { command docker --host=unix:///var/run/docker.sock "$@"; }
pilot_compose() {
  local profile_args=()
  if [[ "${1:-}" == "--profile" ]]; then
    profile_args=(--profile "${2:?missing profile}")
    shift 2
  fi
  ( cd "${repo_root}"; node --import tsx scripts/pilot-compose.ts --project "${PILOT_COMPOSE_PROJECT}" "${profile_args[@]}" -- "$@" )
}
