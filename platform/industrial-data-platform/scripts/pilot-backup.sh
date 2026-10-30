#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "${repo_root}/scripts/pilot-compose-common.sh"
backup_id="$(node -e 'console.log(require("node:crypto").randomUUID())')"
stamp="$(date -u +%Y%m%dT%H%M%SZ)-${backup_id}"
work="${repo_root}/deploy/pilot/backups/${stamp}"
control="${work}.control"
created_at="$(node -e 'console.log(new Date().toISOString())')"
mkdir -p "${work}/objects"
mkdir -p "${control}"
chmod 700 "${work}"
chmod 700 "${control}"
export PILOT_BACKUP_UID="${PILOT_BACKUP_UID:-$(id -u)}"
export PILOT_BACKUP_GID="${PILOT_BACKUP_GID:-$(id -g)}"
cleanup() {
  rm -rf "${work}" "${work}.tar" "${control}"
}
trap cleanup EXIT

running_services="$(pilot_compose ps --status running --services)"
for writer in app reviewer worker-node worker-python worker-rust worker-julia outbox acquisition-controller workflow-controller install journal-init minio-init object-restore r2-verify; do
  if printf '%s\n' "${running_services}" | grep -Fxq "${writer}"; then
    printf 'Backup requires a quiesced deployment; stop write-capable service %s and retry.\n' "${writer}" >&2
    exit 1
  fi
done

# The alert CTE is also the restore inventory authority. Timestamps are encoded
# as exact epoch numerics and textual identities sort in C collation so its
# digest is independent of the source/target session timezone and locale.
checkpoint_sql="
WITH alert_reference_rows AS (
 SELECT tenant_id,rule_id,revision,'RULE_DECLARATION'::text AS kind,rule_id AS row_id,declaration AS reference FROM scale_runtime.alert_rule_revision
 UNION ALL
 SELECT tenant_id,rule_id,revision,'OCCURRENCE'::text AS kind,occurrence_id AS row_id,observation_ref AS reference FROM scale_runtime.alert_occurrence
), alert_reference_inventory AS (
 SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'tenantId',tenant_id,'ruleId',rule_id,'revision',revision,'rowId',row_id,'reference',reference)
   ORDER BY tenant_id COLLATE \"C\",kind COLLATE \"C\",rule_id COLLATE \"C\",revision,row_id COLLATE \"C\"),'[]'::jsonb) AS reference_rows FROM alert_reference_rows
), alert_inventory AS (
 SELECT (SELECT count(*) FROM scale_runtime.alert_rule_revision)::bigint AS revisions,
 (SELECT count(*) FROM scale_runtime.alert_occurrence)::bigint AS occurrences,
 (SELECT count(*) FROM scale_runtime.alert_delivery)::bigint AS deliveries,
 (SELECT count(*) FROM scale_runtime.alert_delivery_event)::bigint AS events,
 (SELECT count(*) FROM scale_runtime.alert_delivery WHERE state IN ('PENDING','LEASED','UNKNOWN'))::bigint AS active_deliveries,
 encode(sha256(convert_to(jsonb_build_object(
   'alert_rule_revision', (SELECT encode(sha256(convert_to(COALESCE(string_agg(encode(sha256(convert_to((to_jsonb(row)||jsonb_build_object('recorded_at',extract(epoch FROM recorded_at)))::text,'UTF8')),'hex'),'' ORDER BY tenant_id COLLATE \"C\",rule_id COLLATE \"C\",revision),''),'UTF8')),'hex') FROM scale_runtime.alert_rule_revision row),
   'alert_occurrence', (SELECT encode(sha256(convert_to(COALESCE(string_agg(encode(sha256(convert_to((to_jsonb(row)||jsonb_build_object('recorded_at',extract(epoch FROM recorded_at),'deadline_at',extract(epoch FROM deadline_at),'retain_until',extract(epoch FROM retain_until)))::text,'UTF8')),'hex'),'' ORDER BY tenant_id COLLATE \"C\",occurrence_id COLLATE \"C\"),''),'UTF8')),'hex') FROM scale_runtime.alert_occurrence row),
   'alert_delivery', (SELECT encode(sha256(convert_to(COALESCE(string_agg(encode(sha256(convert_to((to_jsonb(row)||jsonb_build_object('lease_until',extract(epoch FROM lease_until),'next_at',extract(epoch FROM next_at)))::text,'UTF8')),'hex'),'' ORDER BY tenant_id COLLATE \"C\",occurrence_id COLLATE \"C\"),''),'UTF8')),'hex') FROM scale_runtime.alert_delivery row),
   'alert_delivery_event', (SELECT encode(sha256(convert_to(COALESCE(string_agg(encode(sha256(convert_to((to_jsonb(row)||jsonb_build_object('recorded_at',extract(epoch FROM recorded_at)))::text,'UTF8')),'hex'),'' ORDER BY tenant_id COLLATE \"C\",occurrence_id COLLATE \"C\",ordinal),''),'UTF8')),'hex') FROM scale_runtime.alert_delivery_event row)
 )::text,'UTF8')),'hex') AS state_digest,
 (SELECT scale_runtime.product_hash_v1(reference_rows) FROM alert_reference_inventory) AS reference_digest
), workflow_state AS (
 SELECT count(*) FILTER(WHERE state IN ('queued','leased'))::bigint AS active_runs FROM scale_runtime.workflow_run
), workflow_inventory AS (
 SELECT(SELECT count(*) FROM scale_runtime.workflow_definition_revision)::bigint AS definitions,
 (SELECT count(*) FROM scale_runtime.workflow_run)::bigint AS runs,
 (SELECT count(*) FROM scale_runtime.workflow_step)::bigint AS steps,
 (SELECT count(*) FROM scale_runtime.workflow_occurrence)::bigint AS occurrences,
 (SELECT max(mark) FROM (SELECT max(recorded_at) mark FROM scale_runtime.workflow_definition_revision UNION ALL SELECT max(updated_at) FROM scale_runtime.workflow_run UNION ALL SELECT max(recorded_at) FROM scale_runtime.workflow_step UNION ALL SELECT max(recorded_at) FROM scale_runtime.workflow_occurrence) marks) AS watermark
), acquisition_state AS (
 SELECT count(*) FILTER (WHERE state IN ('leased','retry'))::bigint AS active_runs FROM scale_runtime.acquisition_run
), acquisition_inventory AS (
 SELECT (SELECT count(*) FROM scale_runtime.acquisition_plan_revision)::bigint AS revisions,
 (SELECT count(*) FROM scale_runtime.acquisition_run)::bigint AS runs,
 (SELECT count(*) FROM scale_runtime.acquisition_page)::bigint AS pages,
 (SELECT count(*) FROM scale_runtime.acquisition_checkpoint)::bigint AS checkpoints,
 (SELECT max(mark) FROM (SELECT max(recorded_at) mark FROM scale_runtime.acquisition_plan_revision UNION ALL SELECT max(COALESCE(finished_at,started_at)) FROM scale_runtime.acquisition_run UNION ALL SELECT max(recorded_at) FROM scale_runtime.acquisition_page UNION ALL SELECT max(recorded_at) FROM scale_runtime.acquisition_checkpoint) marks) AS watermark
), job_state AS (
  SELECT
    count(*)::bigint AS job_count,
    count(*) FILTER (WHERE state IN ('queued', 'leased', 'retry'))::bigint AS active_jobs,
    count(*) FILTER (WHERE state = 'succeeded')::bigint AS succeeded_jobs,
    max(updated_at) AS job_watermark
  FROM scale_runtime.compute_job
), outbox_state AS (
  SELECT
    count(*)::bigint AS outbox_count,
    count(*) FILTER (WHERE published_at IS NULL)::bigint AS unpublished_outbox,
    count(*) FILTER (WHERE publisher_id IS NOT NULL OR lease_until IS NOT NULL)::bigint AS in_flight_outbox,
    max(COALESCE(published_at, created_at)) AS outbox_watermark
  FROM scale_runtime.compute_outbox
)
SELECT json_build_object(
  'contract', 'pilot.backup-checkpoint.v5',
  'schemaVersion', (SELECT max(version) FROM scale_runtime.schema_version),
  'walLsn', pg_current_wal_lsn()::text,
  'activeJobs', job_state.active_jobs,
  'activeAlertDeliveries', alert_inventory.active_deliveries,
  'alertRuleRevisionCount', alert_inventory.revisions,
  'alertOccurrenceCount', alert_inventory.occurrences,
  'alertDeliveryCount', alert_inventory.deliveries,
  'alertDeliveryEventCount', alert_inventory.events,
  'alertStateDigest', alert_inventory.state_digest,
  'alertReferenceDigest', alert_inventory.reference_digest,
  'activeWorkflows', workflow_state.active_runs,
  'workflowDefinitionCount', workflow_inventory.definitions,
  'workflowRunCount', workflow_inventory.runs,
  'workflowStepCount', workflow_inventory.steps,
  'workflowOccurrenceCount', workflow_inventory.occurrences,
  'workflowWatermark', CASE WHEN workflow_inventory.watermark IS NULL THEN NULL ELSE to_char(workflow_inventory.watermark AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END,
  'activeAcquisitionRuns', acquisition_state.active_runs,
  'acquisitionRevisionCount', acquisition_inventory.revisions,
  'acquisitionRunCount', acquisition_inventory.runs,
  'acquisitionPageCount', acquisition_inventory.pages,
  'acquisitionCheckpointCount', acquisition_inventory.checkpoints,
  'acquisitionWatermark', CASE WHEN acquisition_inventory.watermark IS NULL THEN NULL ELSE to_char(acquisition_inventory.watermark AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END,
  'unpublishedOutbox', outbox_state.unpublished_outbox,
  'inFlightOutbox', outbox_state.in_flight_outbox,
  'attemptEventCount', (SELECT count(*) FROM scale_runtime.compute_attempt_event),
  'attemptEventWatermark', (SELECT to_char(max(recorded_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') FROM scale_runtime.compute_attempt_event),
  'jobCount', job_state.job_count,
  'outboxCount', outbox_state.outbox_count,
  'succeededJobs', job_state.succeeded_jobs,
  'jobWatermark', CASE WHEN job_state.job_watermark IS NULL THEN NULL ELSE to_char(job_state.job_watermark AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END,
  'outboxWatermark', CASE WHEN outbox_state.outbox_watermark IS NULL THEN NULL ELSE to_char(outbox_state.outbox_watermark AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END
)
FROM job_state CROSS JOIN outbox_state CROSS JOIN acquisition_state CROSS JOIN acquisition_inventory CROSS JOIN workflow_state CROSS JOIN workflow_inventory CROSS JOIN alert_inventory;"

capture_checkpoint() {
  pilot_compose exec -T postgres psql --username pilot_admin --dbname pilot --tuples-only --no-align --command "${checkpoint_sql}" > "$1"
}

capture_checkpoint "${control}/checkpoint-start.json"
pilot_compose exec -T postgres pg_dump --username pilot_admin --dbname pilot --format=custom > "${work}/postgres.dump"
capture_checkpoint "${control}/checkpoint-post-dump.json"
pilot_compose --profile backup run --rm --no-deps -T journal-backup verify /ledger > "${control}/journal-before.json"
pilot_compose --profile backup run --rm --no-deps -T object-backup export "/backups/${stamp}/objects"
pilot_compose --profile backup run --rm --no-deps -T journal-backup export /ledger "/backups/${stamp}/journal" > "${control}/journal-after.json"
capture_checkpoint "${control}/checkpoint-end.json"
node --import tsx "${repo_root}/scripts/pilot-backup-manifest.ts" create \
  "${work}" "${backup_id}" "${created_at}" \
  "${control}/checkpoint-start.json" "${control}/checkpoint-post-dump.json" "${control}/checkpoint-end.json" \
  "${control}/journal-before.json" "${control}/journal-after.json" "${work}/backup-manifest.json"
tar -C "${work}" -cf "${work}.tar" backup-manifest.json postgres.dump objects journal
node --import tsx "${repo_root}/scripts/pilot-crypt.ts" encrypt "${work}.tar" "${work}.tar.enc" "${repo_root}/deploy/pilot/secrets/backup_encryption_key"
printf 'Encrypted backup: %s.tar.enc (backup %s)\n' "${work}" "${backup_id}"
