#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
encrypted_backup="${1:-}"
if [[ -z "${encrypted_backup}" || ! -f "${encrypted_backup}" || ! -f "${encrypted_backup}.json" ]]; then
  printf 'Usage: %s deploy/pilot/backups/TIMESTAMP.tar.enc\n' "$0" >&2
  exit 2
fi

work="$(mktemp -d "${repo_root}/deploy/pilot/backups/.restore-XXXXXX")"
control="$(mktemp -d "${repo_root}/deploy/pilot/backups/.restore-control-XXXXXX")"
postgres_container="idp-pilot-restore-pg-$RANDOM"
restore_network="idp-pilot-restore-$RANDOM"
export PILOT_BACKUP_UID="${PILOT_BACKUP_UID:-$(id -u)}"
export PILOT_BACKUP_GID="${PILOT_BACKUP_GID:-$(id -g)}"
: "${PILOT_RESTORE_OBJECT_ENDPOINT:?set PILOT_RESTORE_OBJECT_ENDPOINT to an isolated recovery endpoint}"
: "${PILOT_RESTORE_OBJECT_BUCKET:?set PILOT_RESTORE_OBJECT_BUCKET to an isolated recovery bucket}"
cleanup() {
  docker rm -f "${postgres_container}" >/dev/null 2>&1 || true
  docker network rm "${restore_network}" >/dev/null 2>&1 || true
  rm -rf "${work}" "${control}"
}
trap cleanup EXIT

node --import tsx "${repo_root}/scripts/pilot-crypt.ts" decrypt "${encrypted_backup}" "${control}/backup.tar" "${repo_root}/deploy/pilot/secrets/backup_encryption_key"
tar -C "${work}" -xf "${control}/backup.tar"
test -s "${work}/postgres.dump"
test -d "${work}/objects"
if [[ ! -d "${work}/journal" ]]; then
  printf 'Backup predates the journal-complete recovery contract and cannot establish evidence authority.\n' >&2
  exit 1
fi

backup_verification="${control}/backup-verification.json"
node --import tsx "${repo_root}/scripts/pilot-backup-manifest.ts" verify "${work}" > "${backup_verification}"
journal_report="${control}/journal-report.json"
node --import tsx "${repo_root}/scripts/pilot-journal-snapshot.ts" verify "${work}/journal" > "${journal_report}"

docker network create --internal "${restore_network}" >/dev/null
docker run --detach --rm --name "${postgres_container}" --network "${restore_network}" --env POSTGRES_HOST_AUTH_METHOD=trust postgres:16.10-bookworm@sha256:38471f330eb885e04de130b768d6db4e10469e2311879c7e5c699f6d2d8a1c74 >/dev/null
for _ in $(seq 1 60); do
  if docker exec "${postgres_container}" pg_isready --username postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "${postgres_container}" createdb --username postgres pilot_restore
docker exec -i "${postgres_container}" pg_restore --username postgres --dbname pilot_restore --no-owner --no-acl --exit-on-error < "${work}/postgres.dump"
table_count="$(docker exec "${postgres_container}" psql --username postgres --dbname pilot_restore --tuples-only --no-align --command "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'scale_runtime'")"
schema_version="$(docker exec "${postgres_container}" psql --username postgres --dbname pilot_restore --tuples-only --no-align --command "SELECT COALESCE(MAX(version), '') FROM scale_runtime.schema_version")"
object_count="$(find "${work}/objects" -type f -name '*.bin' | wc -l | tr -d ' ')"
if [[ "${table_count}" -lt 26 || "${schema_version}" != "0008" ]]; then
  printf 'Restore rehearsal requires schema 0008 with at least 26 scale_runtime tables; found schema %s and %s tables.\n' "${schema_version}" "${table_count}" >&2
  exit 1
fi
compute_results="${control}/compute-results.json"
docker exec "${postgres_container}" psql --username postgres --dbname pilot_restore --tuples-only --no-align --command \
  "SELECT COALESCE(json_agg(json_build_object('tenantId', tenant_id, 'jobId', id, 'outputDigest', output_digest) ORDER BY id), '[]'::json)::text FROM scale_runtime.compute_job WHERE state = 'succeeded'" \
  > "${compute_results}"
relative_work="${work#${repo_root}/deploy/pilot/backups/}"
object_report="${control}/object-report.json"
docker compose -f "${repo_root}/deploy/pilot/compose.yml" --profile recovery run --rm --no-deps -T \
  object-restore import "/backups/${relative_work}/objects" > "${object_report}"
node --import tsx "${repo_root}/scripts/pilot-recovery-receipt.ts" \
  "${table_count}" "${schema_version}" "${object_count}" "${PILOT_RESTORE_OBJECT_BUCKET}" \
  "${object_report}" "${journal_report}" "${compute_results}" "${work}/objects/manifest.json" \
  "${work}/backup-manifest.json" "${backup_verification}" "${encrypted_backup}.json" \
  "${encrypted_backup}" "${control}/backup.tar"
