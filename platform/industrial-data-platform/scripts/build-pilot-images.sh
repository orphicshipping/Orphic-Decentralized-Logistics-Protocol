#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${repo_root}"
compose_file="${repo_root}/deploy/pilot/compose.yml"
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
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
export PILOT_OIDC_ISSUER="${PILOT_OIDC_ISSUER:-https://identity.invalid/}"
export PILOT_OIDC_AUDIENCE="${PILOT_OIDC_AUDIENCE:-pilot-build}"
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

for service in app worker-node worker-python worker-rust worker-julia twin twin-auth; do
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
  if [[ "${PILOT_PRUNE_BUILD_CACHE:-false}" == "true" ]]; then
    docker builder prune --force --all >/dev/null
  fi
done

app="$(docker image inspect --format '{{.Id}}' "idp-pilot-app:${release}")"
node="$(docker image inspect --format '{{.Id}}' "idp-pilot-worker-node:${release}")"
python="$(docker image inspect --format '{{.Id}}' "idp-pilot-worker-python:${release}")"
rust="$(docker image inspect --format '{{.Id}}' "idp-pilot-worker-rust:${release}")"
julia="$(docker image inspect --format '{{.Id}}' "idp-pilot-worker-julia:${release}")"
twin="$(docker image inspect --format '{{.Id}}' "orphic-real-time-twin:${release}")"
gateway="$(docker image inspect --format '{{.Id}}' "idp-pilot-gateway:${release}")"

cat > "${repo_root}/deploy/pilot/.image-digests.env" <<EOF
PILOT_APP_IMAGE_DIGEST=${app}
PILOT_NODE_IMAGE_DIGEST=${node}
PILOT_PYTHON_IMAGE_DIGEST=${python}
PILOT_RUST_IMAGE_DIGEST=${rust}
PILOT_JULIA_IMAGE_DIGEST=${julia}
PILOT_TWIN_IMAGE_DIGEST=${twin}
PILOT_TWIN_AUTH_IMAGE=${gateway}
EOF

node --import tsx "${repo_root}/scripts/write-image-lock.ts" "${release}" "${app}" "${node}" "${python}" "${rust}" "${julia}" "${twin}" "${gateway}"
cat > "${repo_root}/deploy/pilot/compose.images.yml" <<EOF
services:
  app: { image: "${app}", build: null }
  reviewer: { image: "${app}" }
  worker-node: { image: "${node}", build: null }
  kernel-node: { image: "${node}" }
  worker-python: { image: "${python}", build: null }
  kernel-python: { image: "${python}" }
  worker-rust: { image: "${rust}", build: null }
  kernel-rust: { image: "${rust}" }
  worker-julia: { image: "${julia}", build: null }
  kernel-julia: { image: "${julia}" }
  twin: { image: "${twin}", build: null }
  twin-auth: { image: "${gateway}", build: null }
  outbox: { image: "${node}", build: null }
  install: { image: "${node}", build: null }
  minio-init: { image: "${node}" }
  kernel-socket-init: { image: "${node}" }
  journal-init: { image: "${node}" }
  object-backup: { image: "${node}" }
  journal-backup: { image: "${node}" }
  object-restore: { image: "${node}" }
  r2-verify: { image: "${node}" }
EOF
printf 'Built release %s. Source deploy/pilot/.image-digests.env before installation.\n' "${release}"
