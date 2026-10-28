#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secret_dir="${1:-${repo_root}/deploy/pilot/secrets}"
mkdir -p "${secret_dir}"
chmod 700 "${secret_dir}"
umask 077

# OAuth2 Proxy reads the cookie file as bytes without trimming line endings.
# Preserve valid existing raw or URL-safe-base64 keys; never silently rotate a
# session key. Validate it before writing any other missing secret files.
validate_cookie_secret() {
  node - "$1" <<'NODE'
const fs = require("node:fs")
const file = process.argv[2]
try {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error()
  const bytes = fs.readFileSync(file)
  let valid = [16, 24, 32].includes(bytes.length)
  // Match v7.12's SecretBytes: remove trailing padding before the decoder
  // ignores CR/LF; standard-base64 '+' and '/' must not be accepted here.
  const encoded = bytes.toString("latin1").replace(/=+$/, "").replace(/[\r\n]/g, "")
  if (/^[A-Za-z0-9_-]*$/.test(encoded) && encoded.length % 4 !== 1) {
    valid ||= [16, 24, 32].includes(Buffer.from(encoded, "base64url").length)
  }
  if (!valid) throw new Error()
} catch {
  console.error("twin_cookie_secret is invalid: expected a regular, non-symlink file containing 16, 24, or 32 raw key bytes or a vendor-compatible URL-safe encoding. Existing bytes were preserved; replace them only through an explicit key migration.")
  process.exit(1)
}
NODE
}

cookie_secret_file="${secret_dir}/twin_cookie_secret"
if [[ -e "${cookie_secret_file}" || -L "${cookie_secret_file}" ]]; then
  validate_cookie_secret "${cookie_secret_file}"
else
  cookie_secret_temp="$(mktemp "${secret_dir}/.twin-cookie-XXXXXX")"
  trap 'if [[ -n "${cookie_secret_temp:-}" ]]; then rm -f -- "${cookie_secret_temp}"; fi' EXIT
  # Do not pass binary key bytes through command substitution or add a newline.
  openssl rand 32 > "${cookie_secret_temp}"
  validate_cookie_secret "${cookie_secret_temp}"
  # Atomic no-clobber publication also refuses a key created during this run.
  ln -T -- "${cookie_secret_temp}" "${cookie_secret_file}"
  rm -f -- "${cookie_secret_temp}"
  cookie_secret_temp=""
fi

write_secret() {
  local name="$1"
  local value="$2"
  if [[ ! -e "${secret_dir}/${name}" ]]; then
    printf '%s' "${value}" > "${secret_dir}/${name}"
  fi
}

random_hex() {
  openssl rand -hex "$1"
}

worker_runtimes=(node python rust julia)

write_secret postgres_admin_password "$(random_hex 24)"
for runtime in "${worker_runtimes[@]}"; do
  write_secret "postgres_worker_${runtime}_password" "$(random_hex 24)"
done
write_secret postgres_publisher_password "$(random_hex 24)"
write_secret postgres_api_password "$(random_hex 24)"
write_secret postgres_metrics_password "$(random_hex 24)"
write_secret postgres_reviewer_password "$(random_hex 24)"
write_secret minio_root_user "root$(random_hex 8)"
write_secret minio_root_password "$(random_hex 32)"
write_secret object_access_key "pilot$(random_hex 10)"
write_secret object_secret_key "$(random_hex 32)"
write_secret restore_object_access_key "restore$(random_hex 10)"
write_secret restore_object_secret_key "$(random_hex 32)"
write_secret object_encryption_key "$(openssl rand -base64 32 | tr -d '\n')"
write_secret backup_encryption_key "$(openssl rand -base64 32 | tr -d '\n')"
write_secret metrics_token "$(random_hex 32)"
if [[ ! -e "${secret_dir}/twin_oidc_client_secret" ]]; then
  oidc_client_secret_source="${PILOT_TWIN_OIDC_CLIENT_SECRET_FILE:-}"
  if [[ -z "${oidc_client_secret_source}" || ! -r "${oidc_client_secret_source}" ]]; then
    printf 'PILOT_TWIN_OIDC_CLIENT_SECRET_FILE must name the readable secret issued for the twin OIDC client.\n' >&2
    exit 1
  fi
  cp "${oidc_client_secret_source}" "${secret_dir}/twin_oidc_client_secret"
fi

write_secret postgres_admin_url "postgresql://pilot_admin:$(cat "${secret_dir}/postgres_admin_password")@postgres:5432/pilot"
for runtime in "${worker_runtimes[@]}"; do
  write_secret "postgres_worker_${runtime}_url" "postgresql://pilot_worker_${runtime}:$(cat "${secret_dir}/postgres_worker_${runtime}_password")@postgres:5432/pilot"
done
write_secret postgres_publisher_url "postgresql://pilot_publisher:$(cat "${secret_dir}/postgres_publisher_password")@postgres:5432/pilot"
write_secret postgres_api_url "postgresql://pilot_api:$(cat "${secret_dir}/postgres_api_password")@postgres:5432/pilot"
write_secret postgres_metrics_url "postgresql://pilot_metrics:$(cat "${secret_dir}/postgres_metrics_password")@postgres:5432/pilot"
write_secret postgres_reviewer_url "postgresql://pilot_reviewer:$(cat "${secret_dir}/postgres_reviewer_password")@postgres:5432/pilot"

# Docker Compose implements local file-backed secrets as bind mounts, so the
# non-root runtime UID must be able to read the mounted file. The 0700 parent
# directory keeps these files inaccessible to other host users.
find "${secret_dir}" -type f -exec chmod 644 {} +
printf 'Created missing pilot secret files in %s. Existing files were preserved.\n' "${secret_dir}"
