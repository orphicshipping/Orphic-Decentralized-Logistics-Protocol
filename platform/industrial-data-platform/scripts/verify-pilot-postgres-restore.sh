#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Read the real catalog, including methods whose versions differ from
# scale.compute.v1. Only validated source-controlled identities become SQL.
# A temporary file is used because some hosts have /proc/self/fd but no /dev/fd,
# and bash process substitution requires /dev/fd.
catalog_capture="$(mktemp)"
cleanup_catalog() { rm -f "$catalog_capture"; }
trap cleanup_catalog EXIT
if ! (cd "${repo_root}" && node --import tsx --input-type=commonjs <<'NODE'
const { createHash } = require("node:crypto")
const { scalingTransformationCatalog } = require("./src/scaling/catalog.ts")
const { SCALE_SCHEMA_VERSION } = require("./src/scaling/postgres.ts")
const { SCALE_SCHEMA_TABLES } = require("./src/scaling/schema-inventory.ts")
const identities = scalingTransformationCatalog(process.cwd()).map(({id, version}) => ({id, version}))
  .sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : a.version < b.version ? -1 : a.version > b.version ? 1 : 0)
if (!/^[0-9]{4}$/.test(SCALE_SCHEMA_VERSION) || identities.length === 0 || identities.length > 10000
  || identities.some(({id,version}) => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(id) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(version))
  || SCALE_SCHEMA_TABLES.some(name => !/^[a-z_][a-z0-9_]*$/.test(name))
  || new Set(identities.map(({id,version}) => id+"\0"+version)).size !== identities.length) throw new Error("Unsafe or duplicate recovery catalog identities.")
process.stdout.write(SCALE_SCHEMA_VERSION+"\n"+createHash("sha256").update(JSON.stringify(identities)).digest("hex")+"\n"
  +identities.map(({id,version}) => "('"+id+"','"+version+"')").join(",")+"\n"+SCALE_SCHEMA_TABLES.map(name => "('"+name+"')").join(",")+"\n")
NODE
) >"$catalog_capture"; then
  printf 'Cannot bind restore validation to the current catalog.\n' >&2
  exit 1
fi
mapfile -t catalog_binding < "$catalog_capture"
if [[ "${#catalog_binding[@]}" -ne 4 || ! "${catalog_binding[0]}" =~ ^[0-9]{4}$ || ! "${catalog_binding[1]}" =~ ^[0-9a-f]{64}$ || -z "${catalog_binding[2]}" || -z "${catalog_binding[3]}" ]]; then
  printf 'Cannot bind restore validation to the current catalog.\n' >&2
  exit 1
fi
rm -f "$catalog_capture"
trap - EXIT

validation_sql() {
  cat <<SQL
BEGIN;
CREATE TEMP TABLE restore_expected_contract(contract_id text, contract_version text, PRIMARY KEY(contract_id,contract_version)) ON COMMIT DROP;
INSERT INTO restore_expected_contract VALUES ${catalog_binding[2]};
CREATE TEMP TABLE restore_expected_table(table_name text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO restore_expected_table VALUES ${catalog_binding[3]};
CREATE TEMP TABLE restore_expected_capability(role_name text, signature text, PRIMARY KEY(role_name,signature)) ON COMMIT DROP;
INSERT INTO restore_expected_capability VALUES
 ('pilot_api','scale_runtime.api_alert_control_v1(text,text,text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_workflow_control_v1(text,text,text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_acquisition_control_v1(text,text,text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_append_temporal_claim_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_create_package_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_get_package_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_propose_grant_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_authorize_delivery_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_revoke_grant_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_commit_delivery_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_ack_delivery_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_create_correction_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_get_correction_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_get_notice_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_product_ack_correction_v1(text,text,jsonb)'),
 ('pilot_api','scale_runtime.api_enqueue_compute_job_v1(text,text,text,text,text,text,text,text[],text,integer,integer)'),
 ('pilot_api','scale_runtime.api_activate_retained_compute_job_v1(text,text,text,text,text)'),
 ('pilot_api','scale_runtime.api_record_action_proposal_v1(text,text,text,text,text,text,text,text,jsonb,timestamptz)'),
 ('pilot_api','scale_runtime.api_append_audit_v1(text,text,text,text,text,text,jsonb,timestamptz)'),
 ('pilot_api','scale_runtime.record_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamptz)'),
 ('pilot_api','scale_runtime.project_read_receipt_v1(text,text,text,text)'),
 ('pilot_api','scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text)'),
 ('pilot_reviewer','scale_runtime.current_action_reviews_v1(text,text,timestamptz)'),
 ('pilot_reviewer','scale_runtime.record_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamptz)'),
 ('pilot_reviewer','scale_runtime.project_read_receipt_v1(text,text,text,text)'),
 ('pilot_reviewer','scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text)'),
 ('pilot_reviewer','scale_runtime.reviewer_record_action_review_v1(text,text,text,text,text,text,text,timestamptz,timestamptz)'),
 ('pilot_reviewer','scale_runtime.reviewer_revoke_action_review_v1(text,bigint,text,text,timestamptz)'),
 ('pilot_metrics','scale_runtime.metrics_job_state_counts_v1()'),
 ('pilot_metrics','scale_runtime.metrics_current_month_costs_v1()');
CREATE TEMP TABLE restore_expected_select(role_name text, table_name text, PRIMARY KEY(role_name,table_name)) ON COMMIT DROP;
INSERT INTO restore_expected_select VALUES
 ('pilot_api','compute_job'),('pilot_api','compute_attempt_event'),('pilot_api','temporal_claim'),
 ('pilot_reviewer','action_proposal'),('pilot_reviewer','action_review'),('pilot_reviewer','action_review_revocation');
DO \$restore_validation\$
DECLARE
  runtime_roles text[] := ARRAY['pilot_worker','pilot_worker_node','pilot_worker_python','pilot_worker_rust','pilot_worker_julia','pilot_publisher','pilot_metrics','pilot_api','pilot_reviewer'];
  checked_roles text[] := ARRAY['pilot_api','pilot_reviewer','pilot_metrics'];
BEGIN
 IF (SELECT max(version) FROM scale_runtime.schema_version) IS DISTINCT FROM '${catalog_binding[0]}'
   OR (SELECT count(*) FROM information_schema.tables WHERE table_schema='scale_runtime') <> (SELECT count(*) FROM restore_expected_table)
   OR EXISTS(SELECT 1 FROM restore_expected_table e LEFT JOIN pg_class c ON c.oid=to_regclass('scale_runtime.'||e.table_name) WHERE c.oid IS NULL OR c.relkind<>'r')
   OR NOT EXISTS(SELECT 1 FROM scale_runtime.tenant_quota)
   OR NOT EXISTS(SELECT 1 FROM scale_runtime.audit_log)
 THEN RAISE EXCEPTION 'Restore schema, tables, tenant or audit seed validation failed.'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['alert_rule_revision','alert_occurrence','alert_delivery','alert_delivery_event']) expected(table_name)
   LEFT JOIN pg_class c ON c.oid=to_regclass('scale_runtime.'||expected.table_name)
   WHERE c.oid IS NULL OR c.relkind<>'r' OR NOT c.relrowsecurity
     OR EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid))
 THEN RAISE EXCEPTION 'Restore alert identities or deny-all direct-row boundary differ from the alert contract.'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['workflow_definition_revision','workflow_run','workflow_step','workflow_occurrence']) expected(table_name)
   LEFT JOIN pg_class c ON c.oid=to_regclass('scale_runtime.'||expected.table_name)
   WHERE c.oid IS NULL OR c.relkind<>'r' OR NOT c.relrowsecurity
     OR (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid)<>1
     OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname=expected.table_name||'_tenant'
       AND p.polcmd='*' AND p.polpermissive AND p.polroles=ARRAY[0::oid]
       AND pg_get_expr(p.polqual,p.polrelid)='(tenant_id = NULLIF(current_setting(''app.tenant_id''::text, true), ''''::text))'
       AND p.polwithcheck IS NULL))
 THEN RAISE EXCEPTION 'Restore workflow table identities or tenant RLS differ from the coordination contract.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('scale_runtime.compute_attempt_event') AND c.relkind='r' AND c.relrowsecurity
   AND (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid)=1
   AND EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polname='compute_attempt_event_tenant'
    AND p.polcmd='*' AND p.polpermissive AND p.polroles=ARRAY[0::oid] AND p.polwithcheck IS NULL
    AND regexp_replace(pg_get_expr(p.polqual,p.polrelid),'[[:space:]]+',' ','g')='((tenant_id = NULLIF(current_setting(''app.tenant_id''::text, true), ''''::text)) AND (EXISTS ( SELECT 1 FROM scale_runtime.compute_job job WHERE ((job.id = compute_attempt_event.job_id) AND (job.tenant_id = compute_attempt_event.tenant_id)))))'))
  OR EXISTS(SELECT 1 FROM (VALUES
    ('compute_job','compute_job_attempt_custody','scale_runtime.retain_compute_attempt_transition_v1()',17),
    ('compute_attempt_event','compute_attempt_event_immutable','scale_runtime.guard_compute_attempt_event_v1()',31),
    ('compute_attempt_event','compute_attempt_event_no_truncate','scale_runtime.guard_compute_attempt_event_v1()',34)
   ) expected(table_name,trigger_name,signature,trigger_type)
   LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass('scale_runtime.'||expected.table_name) AND t.tgname=expected.trigger_name AND NOT t.tgisinternal
   LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.signature)
   LEFT JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE t.oid IS NULL OR t.tgenabled<>'O' OR t.tgtype<>expected.trigger_type OR t.tgfoid<>p.oid
    OR NOT p.prosecdef OR p.proowner<>n.nspowner OR NOT coalesce(p.proconfig @> ARRAY['search_path=pg_catalog'],false))
 THEN RAISE EXCEPTION 'Restore compute attempt custody table, exact job visibility policy or immutable transition triggers differ.'; END IF;
 IF EXISTS(SELECT 1 FROM restore_expected_contract e LEFT JOIN scale_runtime.transformation_contract c USING(contract_id,contract_version) WHERE c.contract_id IS NULL)
 THEN RAISE EXCEPTION 'Restore does not contain every exact current catalog id/version.'; END IF;
 IF (SELECT count(*) FROM pg_roles WHERE rolname=ANY(checked_roles) AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolinherit) <> cardinality(checked_roles)
   OR EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.member JOIN pg_roles b ON b.oid=m.roleid WHERE a.rolname=ANY(runtime_roles) OR b.rolname=ANY(runtime_roles))
 THEN RAISE EXCEPTION 'Restore runtime identity privileges or memberships are unsafe.'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(checked_roles) r WHERE NOT has_schema_privilege(r,'scale_runtime','USAGE') OR has_schema_privilege(r,'scale_runtime','CREATE'))
 THEN RAISE EXCEPTION 'Restore runtime schema grants differ from the least-privilege contract.'; END IF;
 IF EXISTS(SELECT 1 FROM restore_expected_capability e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature) LEFT JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE p.oid IS NULL OR NOT p.prosecdef OR NOT coalesce(p.proconfig @> ARRAY['search_path=pg_catalog'],false) OR p.proowner<>n.nspowner OR NOT has_function_privilege(e.role_name,p.oid,'EXECUTE'))
   OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN unnest(checked_roles) r
     WHERE n.nspname='scale_runtime' AND has_function_privilege(r,p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM restore_expected_capability e WHERE e.role_name=r AND to_regprocedure(e.signature)=p.oid))
 THEN RAISE EXCEPTION 'Restore API, reviewer or metrics capabilities differ from the exact hardened function signatures.'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN unnest(checked_roles) r WHERE n.nspname='scale_runtime' AND c.relkind IN ('r','p','v','m','f') AND (
   has_table_privilege(r,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
   (has_table_privilege(r,c.oid,'SELECT') AND NOT EXISTS(SELECT 1 FROM restore_expected_select e WHERE e.role_name=r AND e.table_name=c.relname))))
   OR EXISTS(SELECT 1 FROM restore_expected_select e LEFT JOIN pg_class c ON c.oid=to_regclass('scale_runtime.'||e.table_name) WHERE c.oid IS NULL OR NOT c.relrowsecurity OR NOT has_table_privilege(e.role_name,c.oid,'SELECT'))
 THEN RAISE EXCEPTION 'Restore direct table access or tenant RLS differs from the least-privilege contract.'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN unnest(checked_roles) r WHERE n.nspname='scale_runtime' AND c.relkind='S' AND has_sequence_privilege(r,c.oid,'USAGE,SELECT,UPDATE'))
   OR EXISTS(SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(a.attacl) x LEFT JOIN pg_roles r ON r.oid=x.grantee WHERE n.nspname='scale_runtime' AND a.attnum>0 AND NOT a.attisdropped AND (x.grantee=0 OR r.rolname=ANY(runtime_roles)))
 THEN RAISE EXCEPTION 'Restore sequence or column grants bypass the capability boundary.'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE n.nspname='scale_runtime' AND (a.grantee=0 OR (r.rolname=ANY(runtime_roles) AND a.is_grantable)))
   OR EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='scale_runtime' AND a.grantee=0)
   OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='scale_runtime' AND a.grantee=0)
   OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='scale_runtime' AND r.rolname=ANY(runtime_roles))
   OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner WHERE n.nspname='scale_runtime' AND r.rolname=ANY(runtime_roles))
 THEN RAISE EXCEPTION 'Restore PUBLIC grants, grant options or runtime ownership bypass the capability boundary.'; END IF;
END
\$restore_validation\$;
SELECT jsonb_build_object('contract','pilot.postgres-restore.v4','schemaVersion','${catalog_binding[0]}',
 'scaleRuntimeTables',(SELECT count(*) FROM information_schema.tables WHERE table_schema='scale_runtime'),
 'transformationContracts',(SELECT count(*) FROM scale_runtime.transformation_contract),
 'currentCatalogContracts',(SELECT count(*) FROM restore_expected_contract),
 'catalogIdentitySha256','${catalog_binding[1]}',
 'apiFunctions',(SELECT count(*) FROM restore_expected_capability WHERE role_name='pilot_api'),
 'reviewerFunctions',(SELECT count(*) FROM restore_expected_capability WHERE role_name='pilot_reviewer'),
 'metricsFunctions',(SELECT count(*) FROM restore_expected_capability WHERE role_name='pilot_metrics'),
 'metricsAclPreflight','passed','apiReviewerAclPreflight','passed','exactCatalogIdentities','passed',
 'liveVolumeModified',false,'result','passed');
COMMIT;
SQL
}

# The same SQL is consumed by the isolated native recovery fixture and its
# live PostgreSQL negative tests; this path never starts Docker or changes roles.
if [[ "${1:-}" == "--emit-validation-sql" && "$#" -eq 1 ]]; then
  validation_sql
  exit 0
fi
if [[ "$#" -ne 0 ]]; then
  printf 'Usage: %s [--emit-validation-sql]\n' "$0" >&2
  exit 1
fi

source "${repo_root}/scripts/pilot-compose-common.sh"
postgres_image="$(pilot_compose image-id postgres)"
work="$(mktemp -d /tmp/idp-pilot-postgres-restore-XXXXXX)"
restore_container="idp-pilot-restore-pg-$RANDOM"
restore_network="idp-pilot-restore-$RANDOM"
cleanup() {
  docker rm -f "${restore_container}" >/dev/null 2>&1 || true
  docker network rm "${restore_network}" >/dev/null 2>&1 || true
  rm -rf "${work}"
}
trap cleanup EXIT

sql="$(validation_sql)"
source_receipt="$(pilot_compose exec -T postgres psql --username pilot_admin --dbname pilot --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command "${sql}")"
test -n "${source_receipt}"
# Recreate only unprivileged, password-free identities inside the disposable
# server, then preserve the actual database ACLs through dump and restore.
pilot_compose exec -T postgres psql --username pilot_admin --dbname pilot --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command "
 SELECT format('CREATE ROLE %I %s NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;',rolname,CASE WHEN rolcanlogin THEN 'LOGIN' ELSE 'NOLOGIN' END)
 FROM pg_roles WHERE rolname IN ('pilot_worker','pilot_worker_node','pilot_worker_python','pilot_worker_rust','pilot_worker_julia','pilot_publisher','pilot_metrics','pilot_api','pilot_reviewer') ORDER BY rolname;
" > "${work}/runtime-roles.sql"
pilot_compose exec -T postgres pg_dump --username pilot_admin --dbname pilot --format=custom > "${work}/postgres.dump"
test -s "${work}/postgres.dump"
docker network create --internal "${restore_network}" >/dev/null
docker run --detach --rm --name "${restore_container}" --network "${restore_network}" \
  --env POSTGRES_HOST_AUTH_METHOD=trust "${postgres_image}" >/dev/null
ready=false
for _ in $(seq 1 60); do
  if docker exec "${restore_container}" pg_isready --host 127.0.0.1 --username postgres >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
if [[ "${ready}" != true ]]; then printf 'Restore PostgreSQL did not become ready.\n' >&2; exit 1; fi
docker exec "${restore_container}" createdb --username postgres pilot_restore
docker exec -i "${restore_container}" psql --username postgres --dbname pilot_restore --quiet --set ON_ERROR_STOP=1 < "${work}/runtime-roles.sql"
docker exec -i "${restore_container}" pg_restore --username postgres --dbname pilot_restore --no-owner --exit-on-error < "${work}/postgres.dump"
docker exec "${restore_container}" psql --username postgres --dbname pilot_restore --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command "${sql}"
