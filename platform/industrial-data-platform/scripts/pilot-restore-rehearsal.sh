#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
encrypted_backup="${1:-}"
if [[ "$#" -ne 1 || -z "${encrypted_backup}" || ! -f "${encrypted_backup}" || ! -f "${encrypted_backup}.json" ]]; then
  printf 'Usage: %s deploy/pilot/backups/TIMESTAMP.tar.enc\n' "$0" >&2
  exit 2
fi

: "${PILOT_RESTORE_OBJECT_ENDPOINT:?set PILOT_RESTORE_OBJECT_ENDPOINT to an isolated recovery endpoint}"
: "${PILOT_RESTORE_OBJECT_BUCKET:?set PILOT_RESTORE_OBJECT_BUCKET to an isolated recovery bucket}"
source "${repo_root}/scripts/pilot-compose-common.sh"
postgres_image="$(pilot_compose image-id postgres)"
release_binding="$(cd "${repo_root}"; node --import tsx scripts/bind-restore-release.ts capture)"
read -r release_source_commit release_lock_sha < <(node -e 'const b=JSON.parse(process.argv[1]);process.stdout.write(b.sourceCommit+" "+b.imageLockSha256+"\n")' "${release_binding}")
mkdir -p -m 700 "${repo_root}/deploy/pilot/backups"
work="$(mktemp -d "${repo_root}/deploy/pilot/backups/.restore-XXXXXX")"
control="$(mktemp -d "${repo_root}/deploy/pilot/backups/.restore-control-XXXXXX")"
printf '%s\n' "${release_binding}" > "${control}/release-binding.json"
restore_id="$(node -e 'process.stdout.write(require("node:crypto").randomUUID().replaceAll("-",""))')"
postgres_container="idp-pilot-restore-pg-${restore_id}"
restore_network="idp-pilot-restore-${restore_id}"
ownership_file="${PILOT_RESTORE_OWNERSHIP_FILE:-${control}/restore-ownership.json}"
postgres_started=false
network_created=false
export PILOT_BACKUP_UID="${PILOT_BACKUP_UID:-$(id -u)}"
export PILOT_BACKUP_GID="${PILOT_BACKUP_GID:-$(id -g)}"
write_ownership() {
  node --input-type=commonjs - "${ownership_file}" "${restore_id}" "${postgres_container}" "${restore_network}" "${postgres_image}" "$1" <<'NODE'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [file,owner,postgresContainer,network,postgresImage,completed]=process.argv.slice(2),parent=path.dirname(file);
assert.ok(path.isAbsolute(file) && fs.realpathSync(parent)===parent && (fs.statSync(parent).mode&0o077)===0);
assert.match(owner,/^[a-f0-9]{32}$/);assert.equal(postgresContainer,'idp-pilot-restore-pg-'+owner);assert.equal(network,'idp-pilot-restore-'+owner);assert.match(postgresImage,/^sha256:[a-f0-9]{64}$/);
if(fs.existsSync(file)){const stat=fs.lstatSync(file);assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1);const old=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(old.owner,owner);assert.equal(old.postgresContainer,postgresContainer);assert.equal(old.network,network);assert.equal(old.postgresImage,postgresImage)}
const value={contract:'pilot.restore-owned-resources.v1',owner,postgresContainer,network,postgresImage,cleanupCompleted:completed==='true'};
const temporary=file+'.tmp-'+process.pid;fs.writeFileSync(temporary,JSON.stringify(value)+'\n',{mode:0o600,flag:'wx'});fs.renameSync(temporary,file);
NODE
}
cleanup() {
  local cleanup_failed=0 selected identity
  if [[ "${postgres_started}" == true ]]; then
    if ! selected="$(docker ps --all --filter "name=^/${postgres_container}$" --format '{{.ID}}')"; then cleanup_failed=1
    elif [[ -z "${selected}" ]]; then postgres_started=false
    elif [[ "${selected}" =~ ^[a-f0-9]{12,64}$ ]] && identity="$(docker inspect --format '{{index .Config.Labels "io.orphic.restore.owner"}} {{.Name}} {{.Image}}' "${selected}")" && [[ "${identity}" == "${restore_id} /${postgres_container} ${postgres_image}" ]]; then
      if docker rm --force --volumes "${selected}" >/dev/null; then postgres_started=false; else cleanup_failed=1; fi
    else cleanup_failed=1; fi
  fi
  if [[ "${network_created}" == true ]]; then
    if ! selected="$(docker network ls --filter "name=^${restore_network}$" --format '{{.ID}}')"; then cleanup_failed=1
    elif [[ -z "${selected}" ]]; then network_created=false
    elif [[ "${selected}" =~ ^[a-f0-9]{12,64}$ ]] && identity="$(docker network inspect --format '{{index .Labels "io.orphic.restore.owner"}} {{.Name}} {{.Internal}}' "${selected}")" && [[ "${identity}" == "${restore_id} ${restore_network} true" ]]; then
      if docker network rm "${selected}" >/dev/null; then network_created=false; else cleanup_failed=1; fi
    else cleanup_failed=1; fi
  fi
  if [[ "${cleanup_failed}" -eq 0 ]]; then
    write_ownership true || cleanup_failed=1
  fi
  if [[ "${cleanup_failed}" -eq 0 ]]; then rm -rf "${work}" "${control}" || cleanup_failed=1
  else printf 'Owned restore cleanup is incomplete; private ownership witness retained at %s.\n' "${ownership_file}" >&2; fi
  return "${cleanup_failed}"
}
trap 'cleanup || true' EXIT
write_ownership false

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
postgres_validation_sql="${control}/postgres-validation.sql"
bash "${repo_root}/scripts/verify-pilot-postgres-restore.sh" --emit-validation-sql > "${postgres_validation_sql}"

# Intent and exact ownership are retained before invoking a creator. A CLI can
# be interrupted after the daemon accepts creation but before the CLI returns.
network_created=true
docker network create --internal --label "io.orphic.restore.owner=${restore_id}" "${restore_network}" >/dev/null
postgres_started=true
docker run --detach --rm --label "io.orphic.restore.owner=${restore_id}" --name "${postgres_container}" --network "${restore_network}" --env POSTGRES_HOST_AUTH_METHOD=trust "${postgres_image}" >/dev/null
ready=false
for _ in $(seq 1 60); do
  # The image's bootstrap server listens on its Unix socket and then exits.
  # TCP readiness waits for the final server, avoiding that initialization race.
  if docker exec "${postgres_container}" pg_isready --host 127.0.0.1 --username postgres >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
if [[ "${ready}" != true ]]; then printf 'Isolated restore PostgreSQL did not become ready.\n' >&2; exit 1; fi
# No role dump, source passwords, memberships or privileged runtime identities
# enter this server. Even pg_restore authenticates as the unprivileged owner;
# it cannot fall back to its bootstrap administrator through RESET ROLE.
docker exec -i "${postgres_container}" psql --username postgres --dbname postgres --quiet --set ON_ERROR_STOP=1 >/dev/null <<'SQL'
CREATE ROLE pilot_admin LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_worker_node LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_worker_python LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_worker_rust LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_worker_julia LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_publisher LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_metrics LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE ROLE pilot_reviewer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
CREATE DATABASE pilot_restore OWNER pilot_admin;
SQL
docker exec -i "${postgres_container}" pg_restore --username pilot_admin --dbname pilot_restore --no-owner --exit-on-error < "${work}/postgres.dump"
docker exec -i "${postgres_container}" psql --username pilot_admin --dbname pilot_restore --quiet --set ON_ERROR_STOP=1 >/dev/null <<'SQL'
DO $restore_owner_guard$
DECLARE owner_oid oid;
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname='pilot_admin' AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit;
 IF owner_oid IS NULL OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='scale_runtime' AND nspowner=owner_oid)
 OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='scale_runtime' AND c.relowner<>owner_oid)
 OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='scale_runtime' AND p.proowner<>owner_oid)
 OR EXISTS(SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='scale_runtime' AND t.typowner<>owner_oid)
 THEN RAISE EXCEPTION 'Restored database objects must belong to the fixed unprivileged installer identity.'; END IF;
END
$restore_owner_guard$;
SQL
postgres_validation="${control}/postgres-validation.json"
docker exec -i "${postgres_container}" psql --username pilot_admin --dbname pilot_restore --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 < "${postgres_validation_sql}" > "${postgres_validation}"
read -r table_count schema_version < <(node --import tsx --input-type=commonjs - "${postgres_validation}" "${repo_root}/src/scaling/postgres.ts" "${repo_root}/src/scaling/schema-inventory.ts" <<'NODE'
const fs = require("node:fs"), receipt = JSON.parse(fs.readFileSync(process.argv[2],"utf8"))
const { SCALE_SCHEMA_VERSION } = require(process.argv[3])
const { SCALE_SCHEMA_TABLE_COUNT } = require(process.argv[4])
if (receipt.result!=="passed" || receipt.exactCatalogIdentities!=="passed" || receipt.apiReviewerAclPreflight!=="passed" || receipt.metricsAclPreflight!=="passed"
 || !Number.isSafeInteger(receipt.scaleRuntimeTables) || receipt.scaleRuntimeTables!==SCALE_SCHEMA_TABLE_COUNT || receipt.schemaVersion!==SCALE_SCHEMA_VERSION) throw new Error("Restored database qualification is incomplete.")
process.stdout.write(receipt.scaleRuntimeTables+" "+receipt.schemaVersion+"\n")
NODE
)
alert_validation_sql="${control}/alert-validation.sql"
restored_alerts="${control}/restored-alerts.json"
alert_reference_sql="${control}/alert-references.sql"
alert_references="${control}/alert-references.json"
node --import tsx --input-type=commonjs - "${repo_root}/scripts/pilot-backup.sh" "${repo_root}/src/pilot/alert-recovery.ts" > "${alert_validation_sql}" <<'NODE'
const fs = require("node:fs"), { restoredAlertInventorySql } = require(process.argv[3])
process.stdout.write(restoredAlertInventorySql(fs.readFileSync(process.argv[2], "utf8")) + "\n")
NODE
docker exec -i "${postgres_container}" psql --username pilot_admin --dbname pilot_restore --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 < "${alert_validation_sql}" > "${restored_alerts}"
node --import tsx --input-type=commonjs - "${repo_root}/scripts/pilot-backup.sh" "${repo_root}/src/pilot/alert-recovery.ts" > "${alert_reference_sql}" <<'NODE'
const fs = require("node:fs"), { restoredAlertReferencesSql } = require(process.argv[3])
process.stdout.write(restoredAlertReferencesSql(fs.readFileSync(process.argv[2], "utf8")) + "\n")
NODE
docker exec -i "${postgres_container}" psql --username pilot_admin --dbname pilot_restore --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 < "${alert_reference_sql}" > "${alert_references}"
# Compare actual restored rows before object import or any passing receipt.
node --import tsx --input-type=commonjs - "${restored_alerts}" "${work}/backup-manifest.json" "${repo_root}/scripts/pilot-backup-manifest.ts" "${repo_root}/src/pilot/alert-recovery.ts" <<'NODE'
const fs = require("node:fs"), { validateBackupManifest } = require(process.argv[4]), { assertAlertRecoveryRows } = require(process.argv[5])
const backup = validateBackupManifest(JSON.parse(fs.readFileSync(process.argv[3], "utf8")))
assertAlertRecoveryRows(backup.quiescence.checkpoint, JSON.parse(fs.readFileSync(process.argv[2], "utf8")), backup.quiescence.checkpointDigest)
NODE
object_count="$(find "${work}/objects" -type f -name '*.bin' | wc -l | tr -d ' ')"
compute_results="${control}/compute-results.json"
docker exec "${postgres_container}" psql --username pilot_admin --dbname pilot_restore --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command \
  "SELECT COALESCE(json_agg(json_build_object('tenantId', tenant_id, 'jobId', id, 'outputDigest', output_digest) ORDER BY id), '[]'::json)::text FROM scale_runtime.compute_job WHERE state = 'succeeded'" \
  > "${compute_results}"
compute_bindings="${control}/compute-bindings.json"
docker exec "${postgres_container}" psql --username pilot_admin --dbname pilot_restore --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command \
  "SELECT COALESCE(json_agg(json_build_object('tenantId', tenant_id, 'jobId', id, 'outputDigest', output_digest, 'contractId', contract_id, 'contractVersion', contract_version, 'payload', payload) ORDER BY tenant_id, id), '[]'::json)::text FROM scale_runtime.compute_job WHERE state = 'succeeded'" \
  > "${compute_bindings}"
relative_work="${work#${repo_root}/deploy/pilot/backups/}"
object_report="${control}/object-report.json"
pilot_compose --profile recovery run --rm --no-deps -T \
  object-restore import "/backups/${relative_work}/objects" > "${object_report}"
alert_evidence="${control}/alert-evidence.json"
relative_control="${control#${repo_root}/deploy/pilot/backups/}"
pilot_compose --profile recovery run --rm --no-deps -T \
  object-restore verify-alert-evidence "/backups/${relative_work}/objects" "/backups/${relative_work}/backup-manifest.json" "/backups/${relative_control}/restored-alerts.json" "/backups/${relative_control}/alert-references.json" > "${alert_evidence}"
compute_evidence="${control}/compute-evidence.json"
pilot_compose --profile recovery run --rm --no-deps -T \
  object-restore verify-compute-results "/backups/${relative_work}/objects" "/backups/${relative_work}/backup-manifest.json" "/backups/${relative_control}/compute-bindings.json" > "${compute_evidence}"
component_receipt="${control}/component-receipt.json"
node --import tsx "${repo_root}/scripts/pilot-recovery-receipt.ts" \
  "${table_count}" "${schema_version}" "${object_count}" "${PILOT_RESTORE_OBJECT_BUCKET}" \
  "${object_report}" "${journal_report}" "${compute_results}" "${work}/objects/manifest.json" \
  "${work}/backup-manifest.json" "${backup_verification}" "${encrypted_backup}.json" \
  "${encrypted_backup}" "${control}/backup.tar" "${restored_alerts}" "${alert_evidence}" "${compute_evidence}" "${compute_bindings}" > "${component_receipt}"
final_receipt="$(cd "${repo_root}"; node --import tsx scripts/bind-restore-release.ts create "${component_receipt}" "${postgres_validation}" "${compute_results}" "${control}/release-binding.json")"
# Nothing can print a passing full-restore receipt until every component and
# the shared database gate pass and our own container/network/scratch are gone.
cleanup
trap - EXIT
( cd "${repo_root}"; node --import tsx scripts/bind-restore-release.ts assert-source "${release_source_commit}" "${release_lock_sha}" )
printf '%s\n' "${final_receipt}"
