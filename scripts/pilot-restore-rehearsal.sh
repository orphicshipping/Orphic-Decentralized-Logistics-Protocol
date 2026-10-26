#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
encrypted_backup="${1:-}"
if [[ -z "${encrypted_backup}" || ! -f "${encrypted_backup}" || ! -f "${encrypted_backup}.json" ]]; then
  printf 'Usage: %s deploy/pilot/backups/TIMESTAMP.tar.enc\n' "$0" >&2
  exit 2
fi

work="$(mktemp -d /tmp/idp-pilot-restore-XXXXXX)"
postgres_container="idp-pilot-restore-pg-$RANDOM"
minio_container="idp-pilot-restore-object-$RANDOM"
restore_network="idp-pilot-restore-$RANDOM"
object_server_image="${PILOT_OBJECT_SERVER_IMAGE:-quay.io/minio/minio:RELEASE.2025-09-07T16-13-09Z}"
object_client_image="${PILOT_OBJECT_CLIENT_IMAGE:-quay.io/minio/mc:RELEASE.2025-08-13T08-35-41Z}"
cleanup() {
  docker rm -f "${postgres_container}" "${minio_container}" >/dev/null 2>&1 || true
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
object_count="$(find "${work}/objects" -type f | wc -l | tr -d ' ')"
if [[ "${table_count}" -lt 8 ]]; then
  printf 'Restore rehearsal found only %s scale_runtime tables.\n' "${table_count}" >&2
  exit 1
fi
docker run --detach --rm --name "${minio_container}" --network "${restore_network}" \
  --env MINIO_ROOT_USER=restoreadmin --env MINIO_ROOT_PASSWORD=restore-only-password-0123456789 \
  "${object_server_image}" server /data >/dev/null
restored_object_count="$(docker run --rm --network "${restore_network}" --volume "${work}/objects:/restore-objects:ro" \
  --entrypoint /bin/sh "${object_client_image}" -c \
  "until mc alias set restore http://${minio_container}:9000 restoreadmin restore-only-password-0123456789 >/dev/null 2>&1; do sleep 1; done; mc mb --ignore-existing restore/pilot-evidence >/dev/null; mc mirror /restore-objects restore/pilot-evidence >/dev/null; mc find restore/pilot-evidence --type f | wc -l" | tr -d ' ')"
if [[ "${restored_object_count}" != "${object_count}" ]]; then
  printf 'Object restore count mismatch: expected %s, restored %s.\n' "${object_count}" "${restored_object_count}" >&2
  exit 1
fi
printf '{"contract":"pilot.restore-rehearsal.v1","postgresTables":%s,"objectFiles":%s,"restoredObjectFiles":%s,"liveVolumesModified":false,"result":"passed"}\n' "${table_count}" "${object_count}" "${restored_object_count}"
