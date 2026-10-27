#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secret_dir="${1:-${repo_root}/deploy/pilot/secrets}"
mkdir -p "${secret_dir}"
chmod 700 "${secret_dir}"
umask 077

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

write_secret postgres_admin_password "$(random_hex 24)"
write_secret postgres_worker_password "$(random_hex 24)"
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

write_secret postgres_admin_url "postgresql://pilot_admin:$(cat "${secret_dir}/postgres_admin_password")@postgres:5432/pilot"
write_secret postgres_worker_url "postgresql://pilot_worker:$(cat "${secret_dir}/postgres_worker_password")@postgres:5432/pilot"
write_secret postgres_publisher_url "postgresql://pilot_publisher:$(cat "${secret_dir}/postgres_publisher_password")@postgres:5432/pilot"
write_secret postgres_api_url "postgresql://pilot_api:$(cat "${secret_dir}/postgres_api_password")@postgres:5432/pilot"
write_secret postgres_metrics_url "postgresql://pilot_metrics:$(cat "${secret_dir}/postgres_metrics_password")@postgres:5432/pilot"
write_secret postgres_reviewer_url "postgresql://pilot_reviewer:$(cat "${secret_dir}/postgres_reviewer_password")@postgres:5432/pilot"

# Docker Compose implements local file-backed secrets as bind mounts, so the
# non-root runtime UID must be able to read the mounted file. The 0700 parent
# directory keeps these files inaccessible to other host users.
find "${secret_dir}" -type f -exec chmod 644 {} +
printf 'Created missing pilot secret files in %s. Existing files were preserved.\n' "${secret_dir}"
