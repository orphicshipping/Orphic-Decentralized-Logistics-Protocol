#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${repo_root}/deploy/pilot/compose.yml"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
work="${repo_root}/deploy/pilot/backups/${stamp}"
mkdir -p "${work}/objects"
chmod 700 "${work}"
export PILOT_BACKUP_UID="${PILOT_BACKUP_UID:-$(id -u)}"
export PILOT_BACKUP_GID="${PILOT_BACKUP_GID:-$(id -g)}"
cleanup() {
  rm -rf "${work}" "${work}.tar"
}
trap cleanup EXIT

docker compose -f "${compose_file}" exec -T postgres pg_dump --username pilot_admin --dbname pilot --format=custom > "${work}/postgres.dump"
docker compose -f "${compose_file}" --profile backup run --rm --no-deps object-backup export "/backups/${stamp}/objects"
tar -C "${work}" -cf "${work}.tar" postgres.dump objects
node --import tsx "${repo_root}/scripts/pilot-crypt.ts" encrypt "${work}.tar" "${work}.tar.enc" "${repo_root}/deploy/pilot/secrets/backup_encryption_key"
printf 'Encrypted backup: %s.tar.enc\n' "${work}"
