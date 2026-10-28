#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${repo_root}"
compose_file="${repo_root}/deploy/pilot/compose.yml"
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
unset COMPOSE_FILE COMPOSE_ENV_FILES COMPOSE_PROJECT_NAME COMPOSE_PATH_SEPARATOR
export COMPOSE_PROFILES=""
export DOCKER_DEFAULT_PLATFORM=linux/amd64
docker() { command docker --host=unix:///var/run/docker.sock "$@"; }
# Preserve the caller's registry identity and managed proxy configuration.
# When unset, Docker already selects its normal per-user configuration.
if [[ -n "${DOCKER_CONFIG:-}" ]]; then mkdir -p "${DOCKER_CONFIG}"; fi
export PILOT_BUILD_CA_FILE="${PILOT_BUILD_CA_FILE:-${NODE_EXTRA_CA_CERTS:-/dev/null}}"

# Docker's BuildKit sandbox may not inherit host-only DNS entries for a proxy.
# Resolve only the proxy hostname on the host, retain its scheme/credentials/
# port, and pass the resulting URL through Docker's predefined proxy args.
normalize_build_proxy() {
  local raw="${1:-}"
  if [[ -z "${raw}" ]]; then return 0; fi
  node -e '
    const dns = require("node:dns")
    const raw = process.argv[1]
    let url
    try { url = new URL(raw) } catch { process.exit(2) }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) { process.stdout.write(url.toString()); process.exit(0) }
    dns.lookup(url.hostname, { family: 4 }, (error, address) => {
      if (error) process.exit(3)
      url.hostname = address
      process.stdout.write(url.toString())
    })
  ' "${raw}"
}

if [[ -n "${HTTP_PROXY:-}" ]]; then HTTP_PROXY="$(normalize_build_proxy "${HTTP_PROXY}")"; export HTTP_PROXY; fi
if [[ -n "${HTTPS_PROXY:-}" ]]; then HTTPS_PROXY="$(normalize_build_proxy "${HTTPS_PROXY}")"; export HTTPS_PROXY; fi
PILOT_BUILD_SOURCE_COMMIT="$(node --import tsx -e 'import { captureCleanReleaseSource } from "./src/pilot/release-source.ts"; process.stdout.write(captureCleanReleaseSource(process.cwd()).commit)')"
export PILOT_BUILD_SOURCE_COMMIT
# Compose interpolates inactive Julia builds before the Node artifact exists.
# Only this fresh private bootstrap is accepted here; it cannot pass the Julia
# content check. Replace it after the canonical Node build, never from a caller.
julia_guardian_work="$(mktemp -d "${TMPDIR:-/tmp}/orphic-julia-guardian.XXXXXXXX")"
trap 'rm -rf -- "${julia_guardian_work}"' EXIT
mkdir "${julia_guardian_work}/unprepared"
export PILOT_JULIA_GUARDIAN_CONTEXT="${julia_guardian_work}/unprepared"
export PILOT_JULIA_GUARDIAN_SHA256=unprepared
build_image_environment="$(node --import tsx scripts/release-build-plan.ts image-environment)"
mapfile -t build_image_bindings <<< "${build_image_environment}"
if (( ${#build_image_bindings[@]} != 8 )); then
  printf 'The verified build image environment is incomplete.\n' >&2
  exit 2
fi
# Export every validated default too: Compose's implicit .env file cannot
# silently replace a build input that was absent from the parent shell.
for binding in "${build_image_bindings[@]}"; do export "${binding}"; done
revision="${PILOT_BUILD_SOURCE_COMMIT:0:12}"
release="${PILOT_RELEASE:-${revision}}"
if ! [[ "${release}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$ ]] || [[ "${release}" == *..* ]]; then
  printf 'PILOT_RELEASE must be a bounded safe release name.\n' >&2
  exit 2
fi
placeholder="sha256:$(printf '0%.0s' {1..64})"
export PILOT_RELEASE="${release}"
# Build only our named local gateway tag; deployment consumes its emitted ID.
export PILOT_TWIN_AUTH_IMAGE="idp-pilot-gateway:${release}"
export PILOT_POSTGRES_IMAGE="idp-pilot-postgres:${release}"
export PILOT_OBJECT_SERVER_IMAGE="idp-pilot-object:${release}"
export PILOT_METRICS_IMAGE="idp-pilot-metrics:${release}"
export PILOT_OIDC_ISSUER="${PILOT_OIDC_ISSUER:-https://identity.invalid/}"
export PILOT_OIDC_AUDIENCE="${PILOT_OIDC_AUDIENCE:-pilot-build}"
# Compose also interpolates inactive controller profiles during image builds.
# Preserve the twin build's existing default and any supplied tenant selection;
# this value does not grant an identity or authorize any operation.
export PILOT_TENANT_ID="${PILOT_TENANT_ID:-pilot-huron-south}"
export PILOT_OIDC_JWKS_URL="${PILOT_OIDC_JWKS_URL:-https://identity.invalid/.well-known/jwks.json}"
# Compose interpolates the whole release definition even when `build` targets a
# single service. These inert values make image construction independent of a
# live IdP registration; deployment still requires the operator's real values.
export PILOT_TWIN_OIDC_CLIENT_ID="${PILOT_TWIN_OIDC_CLIENT_ID:-pilot-build}"
export PILOT_TWIN_PUBLIC_URL="${PILOT_TWIN_PUBLIC_URL:-https://twin.invalid}"
export PILOT_NODE_IMAGE_DIGEST="${placeholder}"
export PILOT_PYTHON_IMAGE_DIGEST="${placeholder}"
export PILOT_RUST_IMAGE_DIGEST="${placeholder}"
export PILOT_JULIA_IMAGE_DIGEST="${placeholder}"
# The SDK is verified byte-for-byte before Compose is allowed to consume it.
# Its cache lives outside Git; no host compiler or arbitrary tool directory is
# accepted as the source of the pinned gosu build.
sdk_receipt="$(python3 deploy/pilot/services/ensure-go-sdk.py)"
PILOT_GOSU_GO_SDK_CONTEXT="$(node -e 'const x=JSON.parse(process.argv[1]); if(typeof x.contextPath!=="string" || !require("node:path").isAbsolute(x.contextPath))process.exit(2);process.stdout.write(x.contextPath)' "${sdk_receipt}")"
export PILOT_GOSU_GO_SDK_CONTEXT
compiler_receipt="$(python3 deploy/pilot/services/ensure-health-compiler.py)"
PILOT_HEALTH_COMPILER_CONTEXT="$(node -e 'const x=JSON.parse(process.argv[1]); if(typeof x.contextPath!=="string" || !require("node:path").isAbsolute(x.contextPath))process.exit(2);process.stdout.write(x.contextPath)' "${compiler_receipt}")"
export PILOT_HEALTH_COMPILER_CONTEXT
seaweed_receipt="$(python3 deploy/pilot/services/ensure-seaweed-build.py)"
PILOT_SEAWEED_BUILD_CONTEXT="$(node -e 'const x=JSON.parse(process.argv[1]); if(typeof x.contextPath!=="string" || !require("node:path").isAbsolute(x.contextPath))process.exit(2);process.stdout.write(x.contextPath)' "${seaweed_receipt}")"
export PILOT_SEAWEED_BUILD_CONTEXT
gateway_receipt="$(python3 deploy/pilot/gateway/ensure-gateway-build.py)"
PILOT_GATEWAY_BUILD_CONTEXT="$(node -e 'const x=JSON.parse(process.argv[1]); if(typeof x.contextPath!=="string" || !require("node:path").isAbsolute(x.contextPath))process.exit(2);process.stdout.write(x.contextPath)' "${gateway_receipt}")"
export PILOT_GATEWAY_BUILD_CONTEXT
build_attempts="${PILOT_BUILD_ATTEMPTS:-3}"
retry_seconds="${PILOT_BUILD_RETRY_SECONDS:-5}"
if ! [[ "${build_attempts}" =~ ^[1-9][0-9]*$ ]] || (( build_attempts > 10 )); then
  echo "PILOT_BUILD_ATTEMPTS must be an integer from 1 to 10." >&2
  exit 2
fi
if ! [[ "${retry_seconds}" =~ ^[0-9]+$ ]] || (( retry_seconds > 60 )); then
  echo "PILOT_BUILD_RETRY_SECONDS must be an integer from 0 to 60." >&2
  exit 2
fi

mapfile -t build_services < <(node --import tsx scripts/release-build-plan.ts services)
if (( ${#build_services[@]} != 10 )); then
  printf 'The complete internal image build plan is missing.\n' >&2
  exit 2
fi
for service in "${build_services[@]}"; do
  if [[ "${service}" == "kernel-julia" && "${PILOT_JULIA_GUARDIAN_SHA256}" == "unprepared" ]]; then
    printf 'Julia requires the successful same-source Node guardian build first.\n' >&2
    exit 2
  fi
  built=false
  for (( attempt=1; attempt<=build_attempts; attempt+=1 )); do
    if docker compose -f "${compose_file}" build "${service}"; then
      built=true
      break
    fi
    if (( attempt < build_attempts )); then
      printf 'Build %s failed on attempt %d/%d; retrying in %d seconds.\n' "${service}" "${attempt}" "${build_attempts}" "${retry_seconds}" >&2
      sleep "${retry_seconds}"
    fi
  done
  if [[ "${built}" != "true" ]]; then
    printf 'Build %s failed after %d attempts.\n' "${service}" "${build_attempts}" >&2
    exit 1
  fi
  if [[ "${service}" == "worker-node" ]]; then
    # Resolve once after the successful build, then use only its immutable ID.
    node_guardian_image="$(docker image inspect --format '{{.Id}}' "idp-pilot-worker-node:${release}")"
    guardian_receipt="$(node --import tsx scripts/prepare-julia-guardian-context.ts "${PILOT_BUILD_SOURCE_COMMIT}" "${node_guardian_image}" "${julia_guardian_work}" "idp-pilot-worker-node:${release}" "${attempt}")"
    PILOT_JULIA_GUARDIAN_CONTEXT="$(node -e 'const r=JSON.parse(process.argv[1]);if(!require("node:path").isAbsolute(r.contextPath))process.exit(2);process.stdout.write(r.contextPath)' "${guardian_receipt}")"
    PILOT_JULIA_GUARDIAN_SHA256="$(node -e 'const r=JSON.parse(process.argv[1]);if(!/^[a-f0-9]{64}$/.test(r.binarySha256))process.exit(2);process.stdout.write(r.binarySha256)' "${guardian_receipt}")"
    export PILOT_JULIA_GUARDIAN_CONTEXT PILOT_JULIA_GUARDIAN_SHA256
    # Retain actual ID/source/extraction custody in the canonical build log.
    printf '%s\n' "${guardian_receipt}"
  fi
done

vendor_reference="$(node --import tsx scripts/release-build-plan.ts vendor-reference)"
docker pull --platform linux/amd64 "${vendor_reference}"
# One producer publishes all images, every inactive-profile alias and the
# generated environment. The lock is committed last; launch preflight refuses
# any interrupted or mixed set. It rechecks clean source after the final build.
node --import tsx "${repo_root}/scripts/write-image-lock.ts" "${release}"
printf 'Built complete release %s. Run scripts/pilot-compose.ts with an explicit local project.\n' "${release}"
