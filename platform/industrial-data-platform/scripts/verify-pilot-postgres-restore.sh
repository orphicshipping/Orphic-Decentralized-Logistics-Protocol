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

metrics_capability_state="$(docker compose -f "${compose_file}" exec -T postgres psql \
  --username pilot_admin --dbname pilot --tuples-only --no-align --command "
    SELECT
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND function_row.proname IN ('metrics_job_state_counts_v1', 'metrics_current_month_costs_v1')
         AND function_row.prosecdef
         AND function_row.proconfig @> ARRAY['search_path=pg_catalog'])::text || '|' ||
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND function_row.proname IN ('metrics_job_state_counts_v1', 'metrics_current_month_costs_v1')
         AND EXISTS (
           SELECT 1
           FROM aclexplode(COALESCE(function_row.proacl, acldefault('f', function_row.proowner))) function_acl
           WHERE function_acl.grantee = 0 AND function_acl.privilege_type = 'EXECUTE'
         ))::text || '|' ||
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND function_row.proname IN ('metrics_job_state_counts_v1', 'metrics_current_month_costs_v1')
         AND has_function_privilege('pilot_metrics', function_row.oid, 'EXECUTE'))::text || '|' ||
      (SELECT count(*) FROM information_schema.tables table_row
       WHERE table_row.table_schema = 'scale_runtime'
         AND (
           has_table_privilege('pilot_metrics', format('%I.%I', table_row.table_schema, table_row.table_name), 'SELECT')
           OR has_table_privilege('pilot_metrics', format('%I.%I', table_row.table_schema, table_row.table_name), 'INSERT')
           OR has_table_privilege('pilot_metrics', format('%I.%I', table_row.table_schema, table_row.table_name), 'UPDATE')
           OR has_table_privilege('pilot_metrics', format('%I.%I', table_row.table_schema, table_row.table_name), 'DELETE')
         ))::text || '|' ||
      (SELECT count(*)
       FROM pg_attribute attribute_row
       JOIN pg_class table_row ON table_row.oid = attribute_row.attrelid
       JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
       CROSS JOIN LATERAL aclexplode(attribute_row.attacl) column_acl
       LEFT JOIN pg_roles grantee ON grantee.oid = column_acl.grantee
       WHERE namespace_row.nspname = 'scale_runtime'
         AND attribute_row.attnum > 0 AND NOT attribute_row.attisdropped
         AND (
           column_acl.grantee = 0
           OR grantee.rolname IN (
             'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
             'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
           )
         ))::text || '|' ||
      (SELECT count(*) FROM pg_roles role_row
       WHERE role_row.rolname = 'pilot_metrics' AND role_row.rolcanlogin
         AND NOT role_row.rolbypassrls AND NOT role_row.rolsuper
         AND NOT role_row.rolcreatedb AND NOT role_row.rolcreaterole
         AND NOT role_row.rolreplication AND NOT role_row.rolinherit)::text || '|' ||
      CASE WHEN has_schema_privilege('pilot_metrics', 'scale_runtime', 'USAGE') THEN '1' ELSE '0' END || '|' ||
      CASE WHEN has_schema_privilege('pilot_metrics', 'scale_runtime', 'CREATE') THEN '1' ELSE '0' END || '|' ||
      (SELECT count(*) FROM pg_auth_members membership
       JOIN pg_roles member ON member.oid = membership.member
       JOIN pg_roles granted ON granted.oid = membership.roleid
       WHERE member.rolname = 'pilot_metrics' OR granted.rolname = 'pilot_metrics')::text
  ")"
if [[ "${metrics_capability_state}" != "2|0|2|0|0|1|1|0|0" ]]; then
  printf 'Source database metrics capability validation failed: %s.\n' "${metrics_capability_state}" >&2
  exit 1
fi

api_reviewer_capability_state="$(docker compose -f "${compose_file}" exec -T postgres psql \
  --username pilot_admin --dbname pilot --tuples-only --no-align --command "
    SELECT
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND function_row.proname IN (
           'api_enqueue_compute_job_v1', 'api_record_action_proposal_v1', 'api_append_audit_v1',
           'record_read_receipt_v1', 'reviewer_record_action_review_v1', 'reviewer_revoke_action_review_v1'
         )
         AND function_row.prosecdef
         AND function_row.proconfig @> ARRAY['search_path=pg_catalog'])::text || '|' ||
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND function_row.proname IN (
           'api_enqueue_compute_job_v1', 'api_record_action_proposal_v1', 'api_append_audit_v1',
           'record_read_receipt_v1', 'reviewer_record_action_review_v1', 'reviewer_revoke_action_review_v1'
         )
         AND EXISTS (
           SELECT 1 FROM aclexplode(COALESCE(function_row.proacl, acldefault('f', function_row.proowner))) function_acl
           WHERE function_acl.grantee = 0 AND function_acl.privilege_type = 'EXECUTE'
         ))::text || '|' ||
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND function_row.proname IN (
           'api_enqueue_compute_job_v1', 'api_record_action_proposal_v1', 'api_append_audit_v1',
           'record_read_receipt_v1'
         ) AND has_function_privilege('pilot_api', function_row.oid, 'EXECUTE'))::text || '|' ||
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND function_row.proname IN (
           'record_read_receipt_v1', 'reviewer_record_action_review_v1', 'reviewer_revoke_action_review_v1'
         ) AND has_function_privilege('pilot_reviewer', function_row.oid, 'EXECUTE'))::text || '|' ||
      (SELECT count(*) FROM pg_proc function_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
       WHERE namespace_row.nspname = 'scale_runtime'
         AND (
           (has_function_privilege('pilot_api', function_row.oid, 'EXECUTE') AND function_row.proname NOT IN (
             'api_enqueue_compute_job_v1', 'api_record_action_proposal_v1', 'api_append_audit_v1', 'record_read_receipt_v1'
           ))
           OR (has_function_privilege('pilot_reviewer', function_row.oid, 'EXECUTE') AND function_row.proname NOT IN (
             'record_read_receipt_v1', 'reviewer_record_action_review_v1', 'reviewer_revoke_action_review_v1'
           ))
         ))::text || '|' ||
      CASE WHEN has_table_privilege('pilot_api', 'scale_runtime.compute_job', 'SELECT') THEN '1' ELSE '0' END || '|' ||
      (SELECT count(*) FROM information_schema.tables table_row
       WHERE table_row.table_schema = 'scale_runtime'
         AND (
           has_table_privilege('pilot_api', format('%I.%I', table_row.table_schema, table_row.table_name), 'INSERT')
           OR has_table_privilege('pilot_api', format('%I.%I', table_row.table_schema, table_row.table_name), 'UPDATE')
           OR has_table_privilege('pilot_api', format('%I.%I', table_row.table_schema, table_row.table_name), 'DELETE')
           OR (table_row.table_name <> 'compute_job' AND has_table_privilege('pilot_api', format('%I.%I', table_row.table_schema, table_row.table_name), 'SELECT'))
         ))::text || '|' ||
      (SELECT count(*) FROM information_schema.tables table_row
       WHERE table_row.table_schema = 'scale_runtime'
         AND (
           has_table_privilege('pilot_reviewer', format('%I.%I', table_row.table_schema, table_row.table_name), 'INSERT')
           OR has_table_privilege('pilot_reviewer', format('%I.%I', table_row.table_schema, table_row.table_name), 'UPDATE')
           OR has_table_privilege('pilot_reviewer', format('%I.%I', table_row.table_schema, table_row.table_name), 'DELETE')
           OR (
             table_row.table_name NOT IN ('action_proposal', 'action_review', 'action_review_revocation')
             AND has_table_privilege('pilot_reviewer', format('%I.%I', table_row.table_schema, table_row.table_name), 'SELECT')
           )
         ))::text || '|' ||
      (SELECT count(*) FROM pg_class sequence_row
       JOIN pg_namespace namespace_row ON namespace_row.oid = sequence_row.relnamespace
       WHERE namespace_row.nspname = 'scale_runtime' AND sequence_row.relkind = 'S'
         AND (
           has_sequence_privilege('pilot_api', sequence_row.oid, 'USAGE')
           OR has_sequence_privilege('pilot_api', sequence_row.oid, 'SELECT')
           OR has_sequence_privilege('pilot_api', sequence_row.oid, 'UPDATE')
           OR has_sequence_privilege('pilot_reviewer', sequence_row.oid, 'USAGE')
           OR has_sequence_privilege('pilot_reviewer', sequence_row.oid, 'SELECT')
           OR has_sequence_privilege('pilot_reviewer', sequence_row.oid, 'UPDATE')
         ))::text || '|' ||
      (SELECT count(*) FROM pg_roles role_row
       WHERE role_row.rolname IN ('pilot_api', 'pilot_reviewer') AND role_row.rolcanlogin
         AND NOT role_row.rolbypassrls AND NOT role_row.rolsuper
         AND NOT role_row.rolcreatedb AND NOT role_row.rolcreaterole
         AND NOT role_row.rolreplication AND NOT role_row.rolinherit)::text || '|' ||
      CASE WHEN has_schema_privilege('pilot_api', 'scale_runtime', 'USAGE')
             AND has_schema_privilege('pilot_reviewer', 'scale_runtime', 'USAGE')
             AND NOT has_schema_privilege('pilot_api', 'scale_runtime', 'CREATE')
             AND NOT has_schema_privilege('pilot_reviewer', 'scale_runtime', 'CREATE')
           THEN '1' ELSE '0' END || '|' ||
      (SELECT count(*) FROM pg_auth_members membership
       JOIN pg_roles member ON member.oid = membership.member
       JOIN pg_roles granted ON granted.oid = membership.roleid
       WHERE member.rolname IN ('pilot_api', 'pilot_reviewer')
          OR granted.rolname IN ('pilot_api', 'pilot_reviewer'))::text
  ")"
if [[ "${api_reviewer_capability_state}" != "6|0|4|3|0|1|0|0|0|2|1|0" ]]; then
  printf 'Source database API/reviewer capability validation failed: %s.\n' "${api_reviewer_capability_state}" >&2
  exit 1
fi

docker compose -f "${compose_file}" exec -T postgres \
  pg_dump --username pilot_admin --dbname pilot --format=custom > "${work}/postgres.dump"
test -s "${work}/postgres.dump"

docker network create --internal "${restore_network}" >/dev/null
docker run --detach --rm --name "${restore_container}" --network "${restore_network}" \
  --env POSTGRES_HOST_AUTH_METHOD=trust postgres:16.10-bookworm@sha256:38471f330eb885e04de130b768d6db4e10469e2311879c7e5c699f6d2d8a1c74 >/dev/null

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

read -r table_count contract_count current_catalog_count tenant_count audit_count metrics_function_count schema_version < <(
  docker exec "${restore_container}" psql --username postgres --dbname pilot_restore \
    --tuples-only --no-align --field-separator=' ' --command \
    "SELECT
       (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'scale_runtime'),
       (SELECT count(*) FROM scale_runtime.transformation_contract),
       (SELECT count(*) FROM scale_runtime.transformation_contract
          WHERE contract_version = 'scale.compute.v1'
            AND contract_id = ANY (ARRAY[
              'adapter.stac.pydantic',
              'spatial.rtree',
              'projection.corridor-delay.julia',
              'cost.volume-breakpoint',
              'registration.rigid-correlated',
              'replay.recorded-multimodal',
              'uncertainty.covariance-propagate',
              'reconciliation.affine-exact',
              'graph.retrieve-bounded',
              'graph.kernel-eligibility',
              'decision.settlement-capture',
              'logistics.supply-chain-risk',
              'fleet.dispatch-feasibility',
              'booking.intent-check',
              'decision.explain-additive',
              'sensing.camera-ground',
              'simulation.truck-replay',
              'graph.import-graphify',
              'spatial.frame-transform',
              'transformation.evidence-table-join',
              'environmental.corridor-exposure',
              'sensing.spectral-indices',
              'spatial.geodetic-coordinates',
              'spatial.kriging-ordinary',
              'logistics.movement-evidence',
              'routing.route-search',
              'imagery.qualify-candidates',
              'sensing.gnss-solution',
              'spatial.geofence-evidence',
              'spatial.crs-project',
              'measurement.clock-affine',
              'measurement.calibration-affine',
              'measurement.streaming-linear',
              'measurement.reservoir-linear',
              'estimation.linear-gaussian',
              'estimation.residual-replay',
              'estimation.observability',
              'estimation.linear-fit',
              'instrumentation.innovation-monitor',
              'instrumentation.sensor-information',
              'geometry.circle-tangent',
              'geometry.flat-torus',
              'geometry.sphere-geodesic',
              'geometry.spd-affine-invariant',
              'geometry.mesh-edge-path',
              'geometry.square-tile-flow',
              'control.lyapunov-verdict',
              'facility.bim-disposition',
              'retrieval.retained-candidate-rank',
              'workload.yield-budget',
              'instrumentation.investigate',
              'reconciliation.rational-constraints',
              'simulation.oscillator',
              'geometry.curvature-transfer',
              'exchange.inspect-artifact',
              'exchange.map-measurement',
              'instrumentation.calibrated-process',
              'instrumentation.identified-design',
              'instrumentation.replay-check',
              'acquisition.extract-usgs',
              'acquisition.extract-noaa',
              'acquisition.plan-assess',
              'acquisition.checkpoint-transition',
              'science.align-observations',
              'science.replicate-covariance',
              'acquisition.intent-match',
              'acquisition.instrument-batch',
              'evidence.correction-impact',
              'topology.graph-persistence',
              'topology.descent-basins',
              'science.manifold-graph-features',
              'science.graph-attention-project',
              'logistics.wind-route',
              'fleet.cooperative-allocation',
              'fleet.separation-assessment',
              'telemetry.normalize-events',
              'telemetry.window-assess',
              'geometry.mesh-differential',
              'logistics.eta-window',
              'logistics.geofence-transitions',
              'facility.obj-profile',
              'facility.render-brief',
              'maritime.ship-domain',
              'maritime.domain-encounters',
              'carrier.safer-extract',
              'maritime.replay-window',
              'simulation.ship-step'
            ])),
       (SELECT count(*) FROM scale_runtime.tenant_quota),
       (SELECT count(*) FROM scale_runtime.audit_log),
       (SELECT count(*) FROM pg_proc function_row
          JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
          WHERE namespace_row.nspname = 'scale_runtime'
            AND function_row.proname IN ('metrics_job_state_counts_v1', 'metrics_current_month_costs_v1')
            AND function_row.prosecdef
            AND function_row.proconfig @> ARRAY['search_path=pg_catalog']),
       (SELECT COALESCE(MAX(version), '') FROM scale_runtime.schema_version)"
)

if [[ "${schema_version}" != "0006" || "${table_count}" -lt 18 || "${current_catalog_count}" -ne 87 || "${tenant_count}" -lt 1 || "${audit_count}" -lt 1 || "${metrics_function_count}" -ne 2 ]]; then
  printf 'Restore validation failed: schema=%s tables=%s contracts=%s currentCatalog=%s tenants=%s audit=%s metricsFunctions=%s. Required: schema 0006, at least 18 tables, all 87 current contracts, one tenant, one audit record, and both hardened metrics functions.\n' \
    "${schema_version}" "${table_count}" "${contract_count}" "${current_catalog_count}" "${tenant_count}" "${audit_count}" "${metrics_function_count}" >&2
  exit 1
fi

printf '{"contract":"pilot.postgres-restore.v3","schemaVersion":"%s","scaleRuntimeTables":%s,"transformationContracts":%s,"currentCatalogContracts":%s,"tenants":%s,"auditRecords":%s,"metricsFunctions":%s,"metricsAclPreflight":"passed","liveVolumeModified":false,"result":"passed"}\n' \
  "${schema_version}" "${table_count}" "${contract_count}" "${current_catalog_count}" "${tenant_count}" "${audit_count}" "${metrics_function_count}"
