#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${repo_root}/deploy/pilot/compose.yml"
work="$(mktemp -d /tmp/idp-pilot-postgres-restore-XXXXXX)"
restore_container="idp-pilot-restore-pg-$RANDOM"
restore_network="idp-pilot-restore-$RANDOM"

cleanup() {
  docker rm -f "${restore_container}" >/dev/null 2>&1 || true
  docker network rm "${restore_network}" >/dev/null 2>&1 || true
  rm -rf "${work}"
}
trap cleanup EXIT

docker compose -f "${compose_file}" exec -T postgres \
  pg_dump --username pilot_admin --dbname pilot --format=custom > "${work}/postgres.dump"
test -s "${work}/postgres.dump"

docker network create --internal "${restore_network}" >/dev/null
docker run --detach --rm --name "${restore_container}" --network "${restore_network}" \
  --env POSTGRES_HOST_AUTH_METHOD=trust postgres:16.10-bookworm >/dev/null

ready=false
for _ in $(seq 1 60); do
  if docker exec "${restore_container}" pg_isready --username postgres >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "${ready}" != true ]]; then
  printf 'Restore PostgreSQL did not become ready.\n' >&2
  exit 1
fi

docker exec "${restore_container}" createdb --username postgres pilot_restore
docker exec -i "${restore_container}" pg_restore --username postgres --dbname pilot_restore \
  --no-owner --no-acl --exit-on-error < "${work}/postgres.dump"

read -r table_count contract_count tenant_count audit_count < <(
  docker exec "${restore_container}" psql --username postgres --dbname pilot_restore \
    --tuples-only --no-align --field-separator=' ' --command \
    "SELECT
       (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'scale_runtime'),
       (SELECT count(*) FROM scale_runtime.transformation_contract),
       (SELECT count(*) FROM scale_runtime.tenant_quota),
       (SELECT count(*) FROM scale_runtime.audit_log)"
)

if [[ "${table_count}" -lt 8 || "${contract_count}" -lt 4 || "${tenant_count}" -lt 1 || "${audit_count}" -lt 1 ]]; then
  printf 'Restore validation failed: tables=%s contracts=%s tenants=%s audit=%s.\n' \
    "${table_count}" "${contract_count}" "${tenant_count}" "${audit_count}" >&2
  exit 1
fi

printf '{"contract":"pilot.postgres-restore.v1","scaleRuntimeTables":%s,"transformationContracts":%s,"tenants":%s,"auditRecords":%s,"liveVolumeModified":false,"result":"passed"}\n' \
  "${table_count}" "${contract_count}" "${tenant_count}" "${audit_count}"
