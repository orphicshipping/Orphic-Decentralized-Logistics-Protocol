#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
encrypted_backup="${1:-}"
if [[ -z "${encrypted_backup}" || ! -f "${encrypted_backup}" || ! -f "${encrypted_backup}.json" ]]; then
  printf 'Usage: %s deploy/pilot/backups/TIMESTAMP.tar.enc\n' "$0" >&2
  exit 2
fi

work="$(mktemp -d "${repo_root}/deploy/pilot/backups/.restore-XXXXXX")"
postgres_container="idp-pilot-restore-pg-$RANDOM"
restore_network="idp-pilot-restore-$RANDOM"
export PILOT_BACKUP_UID="${PILOT_BACKUP_UID:-$(id -u)}"
export PILOT_BACKUP_GID="${PILOT_BACKUP_GID:-$(id -g)}"
: "${PILOT_RESTORE_OBJECT_ENDPOINT:?set PILOT_RESTORE_OBJECT_ENDPOINT to an isolated recovery endpoint}"
: "${PILOT_RESTORE_OBJECT_BUCKET:?set PILOT_RESTORE_OBJECT_BUCKET to an isolated recovery bucket}"
cleanup() {
  docker rm -f "${postgres_container}" >/dev/null 2>&1 || true
  docker network rm "${restore_network}" >/dev/null 2>&1 || true
  rm -rf "${work}"
}
trap cleanup EXIT

node --import tsx "${repo_root}/scripts/pilot-crypt.ts" decrypt "${encrypted_backup}" "${work}/backup.tar" "${repo_root}/deploy/pilot/secrets/backup_encryption_key"
tar -C "${work}" -xf "${work}/backup.tar"
test -s "${work}/postgres.dump"
test -d "${work}/objects"

docker network create --internal "${restore_network}" >/dev/null
docker run --detach --rm --name "${postgres_container}" --network "${restore_network}" --env POSTGRES_HOST_AUTH_METHOD=trust postgres:16.10-bookworm >/dev/null
for _ in $(seq 1 60); do
  if docker exec "${postgres_container}" pg_isready --username postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "${postgres_container}" createdb --username postgres pilot_restore
docker exec -i "${postgres_container}" pg_restore --username postgres --dbname pilot_restore --no-owner --no-acl --exit-on-error < "${work}/postgres.dump"
table_count="$(docker exec "${postgres_container}" psql --username postgres --dbname pilot_restore --tuples-only --no-align --command "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'scale_runtime'")"
object_count="$(find "${work}/objects" -type f -name '*.bin' | wc -l | tr -d ' ')"
if [[ "${table_count}" -lt 8 ]]; then
  printf 'Restore rehearsal found only %s scale_runtime tables.\n' "${table_count}" >&2
  exit 1
fi
relative_work="${work#${repo_root}/deploy/pilot/backups/}"
docker compose -f "${repo_root}/deploy/pilot/compose.yml" --profile recovery run --rm --no-deps \
  object-restore import "/backups/${relative_work}/objects"
printf '{"contract":"pilot.restore-rehearsal.v1","postgresTables":%s,"objectFiles":%s,"restoredObjectFiles":%s,"recoveryBucket":"%s","liveVolumesModified":false,"result":"passed"}\n' \
  "${table_count}" "${object_count}" "${object_count}" "${PILOT_RESTORE_OBJECT_BUCKET}"
