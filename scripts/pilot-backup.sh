#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${repo_root}/deploy/pilot/compose.yml"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
work="${repo_root}/deploy/pilot/backups/${stamp}"
mkdir -p "${work}/objects"
chmod 700 "${work}"
cleanup() {
  rm -rf "${work}" "${work}.tar"
}
trap cleanup EXIT

docker compose -f "${compose_file}" exec -T postgres pg_dump --username pilot_admin --dbname pilot --format=custom > "${work}/postgres.dump"
docker compose -f "${compose_file}" run --rm --entrypoint /bin/sh minio-init -c 'mc alias set local http://minio:9000 "$(cat /run/secrets/minio_root_user)" "$(cat /run/secrets/minio_root_password)" && mc mirror --preserve --overwrite local/pilot-evidence /backups/'"${stamp}"'/objects'
tar -C "${work}" -cf "${work}.tar" postgres.dump objects
node --import tsx "${repo_root}/scripts/pilot-crypt.ts" encrypt "${work}.tar" "${work}.tar.enc" "${repo_root}/deploy/pilot/secrets/backup_encryption_key"
printf 'Encrypted backup: %s.tar.enc\n' "${work}"
