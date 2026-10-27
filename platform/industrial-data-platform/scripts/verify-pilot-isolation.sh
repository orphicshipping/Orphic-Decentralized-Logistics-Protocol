#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${repo_root}/deploy/pilot/compose.yml"

docker compose -f "${compose_file}" exec -T postgres psql \
  --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 \
  --username pilot_admin --dbname pilot <<'SQL'
BEGIN;

INSERT INTO scale_runtime.tenant_quota (tenant_id, max_queued, max_active, max_payload_bytes)
VALUES ('isolation-probe-other', 1, 1, 1024)
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO scale_runtime.action_proposal
  (action_digest, tenant_id, action_type, resource, scope, purpose, input_digest,
   requested_by, requested_at, payload)
VALUES
  (repeat('a', 64), 'isolation-probe-other', 'shadow.evaluate', 'shadow/other',
   'corridor:other', 'isolation-probe', repeat('b', 64), 'probe', clock_timestamp(), '{}'::jsonb)
ON CONFLICT (action_digest) DO NOTHING;

-- SET ROLE preserves session_user=pilot_admin, so these probes verify ACL,
-- RLS, and owner-path behavior only. tests/scaling.test.ts opens real service
-- login connections for the SECURITY DEFINER session_user identity proof.
SET LOCAL ROLE pilot_api;
SET LOCAL app.tenant_id = 'pilot-huron-south';

DO $check$
DECLARE
  duplicate_proposal boolean;
  quota_read_rejected boolean := false;
  raw_proposal_rejected boolean := false;
  raw_audit_rejected boolean := false;
  cross_capability_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM count(*) FROM scale_runtime.tenant_quota;
  EXCEPTION WHEN insufficient_privilege THEN
    quota_read_rejected := true;
  END;
  IF NOT quota_read_rejected THEN
    RAISE EXCEPTION 'pilot_api retained a raw tenant quota read';
  END IF;

  BEGIN
    INSERT INTO scale_runtime.action_proposal
      (action_digest, tenant_id, action_type, resource, scope, purpose, input_digest,
       requested_by, requested_at, payload)
    VALUES
      (repeat('f', 64), 'pilot-huron-south', 'shadow.evaluate', 'shadow/raw',
       'corridor:huron-south', 'isolation-probe', repeat('e', 64), 'probe', clock_timestamp(), '{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN
    raw_proposal_rejected := true;
  END;
  IF NOT raw_proposal_rejected THEN
    RAISE EXCEPTION 'pilot_api retained raw action proposal INSERT';
  END IF;

  BEGIN
    INSERT INTO scale_runtime.audit_log
      (tenant_id, actor_id, service_id, action, resource, outcome, detail,
       previous_hash, event_hash, occurred_at)
    VALUES
      ('pilot-huron-south', 'probe', 'pilot-api', 'shadow.evaluate', 'own',
       'succeeded', '{}'::jsonb, repeat('0', 64), repeat('1', 64), clock_timestamp());
  EXCEPTION WHEN insufficient_privilege THEN
    raw_audit_rejected := true;
  END;
  IF NOT raw_audit_rejected THEN
    RAISE EXCEPTION 'pilot_api retained raw audit INSERT';
  END IF;

  SELECT scale_runtime.api_record_action_proposal_v1(
    repeat('c', 64), 'pilot-huron-south', 'shadow.evaluate', 'shadow/own',
    'corridor:huron-south', 'isolation-probe', repeat('d', 64), 'probe', '{}'::jsonb, NULL
  ) INTO duplicate_proposal;
  IF duplicate_proposal THEN
    RAISE EXCEPTION 'new API action proposal was unexpectedly reported as duplicate';
  END IF;

  PERFORM * FROM scale_runtime.api_append_audit_v1(
    'pilot-huron-south', 'probe', 'pilot-api', 'shadow.evaluate', 'own',
    'succeeded', '{"isolationProbe":true}'::jsonb, NULL
  );

  BEGIN
    PERFORM scale_runtime.api_record_action_proposal_v1(
      repeat('e', 64), 'isolation-probe-other', 'shadow.evaluate', 'shadow/cross-tenant',
      'corridor:other', 'isolation-probe', repeat('f', 64), 'probe', '{}'::jsonb, NULL
    );
  EXCEPTION WHEN insufficient_privilege THEN
    cross_capability_rejected := true;
  END;
  IF NOT cross_capability_rejected THEN
    RAISE EXCEPTION 'cross-tenant API capability call was not rejected';
  END IF;
END
$check$;

RESET ROLE;

SET LOCAL ROLE pilot_reviewer;
SET LOCAL app.tenant_id = 'pilot-huron-south';

DO $reviewer_check$
DECLARE
  own_actions integer;
  other_actions integer;
  review_seq bigint;
  revocation_seq bigint;
  duplicate_revocation boolean;
  raw_review_rejected boolean := false;
  raw_receipt_rejected boolean := false;
  raw_revocation_rejected boolean := false;
  cross_capability_rejected boolean := false;
  proposal_update_rejected boolean := false;
BEGIN
  SELECT count(*) INTO own_actions FROM scale_runtime.action_proposal
  WHERE tenant_id = 'pilot-huron-south' AND action_digest = repeat('c', 64);
  SELECT count(*) INTO other_actions FROM scale_runtime.action_proposal
  WHERE tenant_id = 'isolation-probe-other' AND action_digest = repeat('a', 64);
  IF own_actions <> 1 OR other_actions <> 0 THEN
    RAISE EXCEPTION 'reviewer action isolation failed: own=%, other=%', own_actions, other_actions;
  END IF;

  BEGIN
    INSERT INTO scale_runtime.action_review
      (action_digest, tenant_id, kind, decision, approved_by, approver_role,
       evidence_digest, scope, purpose, reviewed_at, expires_at)
    VALUES
      (repeat('c', 64), 'pilot-huron-south', 'security-review', 'APPROVED',
       'isolation-reviewer', 'pilot:review', repeat('2', 64), 'corridor:huron-south',
       'isolation-probe', clock_timestamp(), clock_timestamp() + interval '1 day');
  EXCEPTION WHEN insufficient_privilege THEN
    raw_review_rejected := true;
  END;
  IF NOT raw_review_rejected THEN
    RAISE EXCEPTION 'pilot_reviewer retained raw action review INSERT';
  END IF;

  BEGIN
    INSERT INTO scale_runtime.read_receipt
      (tenant_id, subject, surface, purpose, resource, decision, result_digest,
       result_count, previous_hash, receipt_hash, occurred_at)
    VALUES
      ('pilot-huron-south', 'isolation-reviewer', 'api', 'review-action-status',
       'actions/' || repeat('c', 64), 'ALLOWED', repeat('3', 64), 1,
       repeat('0', 64), repeat('4', 64), clock_timestamp());
  EXCEPTION WHEN insufficient_privilege THEN
    raw_receipt_rejected := true;
  END;
  IF NOT raw_receipt_rejected THEN
    RAISE EXCEPTION 'pilot_reviewer retained raw read receipt INSERT';
  END IF;

  SELECT scale_runtime.reviewer_record_action_review_v1(
    'pilot-huron-south', repeat('c', 64), 'security-review', 'APPROVED',
    'isolation-reviewer', 'pilot:review', repeat('2', 64), NULL,
    clock_timestamp() + interval '1 day'
  ) INTO review_seq;

  PERFORM * FROM scale_runtime.record_read_receipt_v1(
    'pilot-huron-south', 'isolation-reviewer', 'api', 'review-action-status',
    'actions/' || repeat('c', 64), 'ALLOWED', repeat('3', 64), 1, NULL
  );

  BEGIN
    INSERT INTO scale_runtime.action_review_revocation
      (review_seq, tenant_id, revoked_by, reason, revoked_at)
    VALUES (review_seq, 'pilot-huron-south', 'isolation-reviewer', 'raw probe', clock_timestamp());
  EXCEPTION WHEN insufficient_privilege THEN
    raw_revocation_rejected := true;
  END;
  IF NOT raw_revocation_rejected THEN
    RAISE EXCEPTION 'pilot_reviewer retained raw action review revocation INSERT';
  END IF;

  SELECT result.revocation_seq, result.duplicate
  INTO revocation_seq, duplicate_revocation
  FROM scale_runtime.reviewer_revoke_action_review_v1(
    'pilot-huron-south', review_seq, 'isolation-reviewer', 'isolation probe complete', NULL
  ) result;
  IF duplicate_revocation OR revocation_seq IS NULL THEN
    RAISE EXCEPTION 'review revocation capability did not create an exact revocation';
  END IF;

  BEGIN
    PERFORM scale_runtime.reviewer_record_action_review_v1(
      'isolation-probe-other', repeat('a', 64), 'security-review', 'APPROVED',
      'isolation-reviewer', 'pilot:review', repeat('5', 64), NULL,
      clock_timestamp() + interval '1 day'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    cross_capability_rejected := true;
  END;
  IF NOT cross_capability_rejected THEN
    RAISE EXCEPTION 'cross-tenant reviewer capability call was not rejected';
  END IF;

  BEGIN
    UPDATE scale_runtime.action_proposal SET state = 'CANCELLED'
    WHERE action_digest = repeat('c', 64);
  EXCEPTION WHEN insufficient_privilege THEN
    proposal_update_rejected := true;
  END;
  IF NOT proposal_update_rejected THEN
    RAISE EXCEPTION 'reviewer was allowed to mutate an action proposal';
  END IF;
END
$reviewer_check$;

RESET ROLE;

DO $runtime_role_check$
DECLARE
  worker_role text;
  table_name text;
  privilege_name text;
  sequence_name text;
  function_signature text;
  role_state record;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_attribute attribute_row
    JOIN pg_class table_row ON table_row.oid = attribute_row.attrelid
    JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
    CROSS JOIN LATERAL aclexplode(attribute_row.attacl) column_acl
    LEFT JOIN pg_roles grantee ON grantee.oid = column_acl.grantee
    WHERE namespace_row.nspname = 'scale_runtime'
      AND attribute_row.attnum > 0
      AND NOT attribute_row.attisdropped
      AND (
        column_acl.grantee = 0
        OR grantee.rolname IN (
          'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
          'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
        )
      )
  ) THEN
    RAISE EXCEPTION 'a runtime service or PUBLIC retains an explicit column privilege';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_auth_members membership
    JOIN pg_roles member ON member.oid = membership.member
    JOIN pg_roles granted ON granted.oid = membership.roleid
    WHERE member.rolname IN (
      'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
      'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
    ) OR granted.rolname IN (
      'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust',
      'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics', 'pilot_api', 'pilot_reviewer'
    )
  ) THEN
    RAISE EXCEPTION 'a runtime service retains an incoming or outgoing role membership';
  END IF;

  FOREACH worker_role IN ARRAY ARRAY[
    'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust', 'pilot_worker_julia'
  ] LOOP
    SELECT * INTO role_state FROM pg_roles WHERE rolname = worker_role;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'required runtime role % is missing', worker_role;
    END IF;
    IF NOT role_state.rolcanlogin OR role_state.rolbypassrls OR role_state.rolsuper
      OR role_state.rolcreatedb OR role_state.rolcreaterole OR role_state.rolreplication
      OR role_state.rolinherit THEN
      RAISE EXCEPTION 'runtime role % retains unsafe role attributes', worker_role;
    END IF;
    IF NOT has_schema_privilege(worker_role, 'scale_runtime', 'USAGE')
      OR has_schema_privilege(worker_role, 'scale_runtime', 'CREATE') THEN
      RAISE EXCEPTION 'runtime role % has unsafe schema privileges', worker_role;
    END IF;

    IF NOT (
      has_table_privilege(worker_role, 'scale_runtime.transformation_contract', 'SELECT')
      AND has_table_privilege(worker_role, 'scale_runtime.worker_contract_binding', 'SELECT')
      AND has_function_privilege(worker_role, 'scale_runtime.worker_lease_next_v1(text,integer,text,text[],text[])', 'EXECUTE')
      AND has_function_privilege(worker_role, 'scale_runtime.worker_heartbeat_job_v1(text,text,text,integer)', 'EXECUTE')
      AND has_function_privilege(worker_role, 'scale_runtime.worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)', 'EXECUTE')
      AND has_function_privilege(worker_role, 'scale_runtime.worker_complete_with_audit_v1(text,text,text,text,text[],text[],text,text,text)', 'EXECUTE')
      AND has_function_privilege(worker_role, 'scale_runtime.worker_fail_with_audit_v1(text,text,text,text,text,integer,text,text)', 'EXECUTE')
    ) THEN
      RAISE EXCEPTION 'runtime role % is missing a required capability', worker_role;
    END IF;

    FOREACH table_name IN ARRAY ARRAY['transformation_contract', 'worker_contract_binding'] LOOP
      FOREACH privilege_name IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
        IF has_table_privilege(worker_role, 'scale_runtime.' || table_name, privilege_name) THEN
          RAISE EXCEPTION 'runtime role % retains % on %', worker_role, privilege_name, table_name;
        END IF;
      END LOOP;
    END LOOP;
    FOREACH table_name IN ARRAY ARRAY[
      'worker_principal', 'tenant_quota', 'compute_job', 'compute_lineage',
      'compute_artifact_lineage', 'transformation_cache', 'compute_outbox',
      'tenant_budget', 'compute_cost', 'audit_log', 'action_proposal',
      'action_review', 'action_review_revocation', 'read_receipt'
    ] LOOP
      FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
        IF has_table_privilege(worker_role, 'scale_runtime.' || table_name, privilege_name) THEN
          RAISE EXCEPTION 'runtime role % retains % on %', worker_role, privilege_name, table_name;
        END IF;
      END LOOP;
    END LOOP;
    FOREACH sequence_name IN ARRAY ARRAY['compute_cost_id_seq', 'audit_log_seq_seq'] LOOP
      FOREACH privilege_name IN ARRAY ARRAY['USAGE', 'SELECT', 'UPDATE'] LOOP
        IF has_sequence_privilege(worker_role, 'scale_runtime.' || sequence_name, privilege_name) THEN
          RAISE EXCEPTION 'runtime role % retains % on sequence %', worker_role, privilege_name, sequence_name;
        END IF;
      END LOOP;
    END LOOP;
    FOREACH function_signature IN ARRAY ARRAY[
      'worker_recover_expired_v1()',
      'worker_complete_job_v1(text,text,text,text,text[],text[])',
      'worker_fail_job_v1(text,text,text,text,text,integer)',
      'resolve_worker_principal_v1(text,text)',
      'contract_maximum_cost_microusd_v1(jsonb,text)',
      'canonical_jsonb_v1(jsonb)',
      'append_service_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)',
      'lease_compute_outbox(text,bigint,integer)',
      'mark_compute_outbox_published(text,text,text)',
      'publisher_mark_with_audit_v1(text,text,text,text,boolean)'
    ] LOOP
      IF has_function_privilege(worker_role, 'scale_runtime.' || function_signature, 'EXECUTE') THEN
        RAISE EXCEPTION 'runtime role % retains EXECUTE on %', worker_role, function_signature;
      END IF;
    END LOOP;
  END LOOP;

  SELECT * INTO role_state FROM pg_roles WHERE rolname = 'pilot_worker';
  IF FOUND THEN
    IF role_state.rolcanlogin OR role_state.rolbypassrls OR role_state.rolsuper
      OR role_state.rolcreatedb OR role_state.rolcreaterole OR role_state.rolreplication
      OR role_state.rolinherit
      OR has_schema_privilege('pilot_worker', 'scale_runtime', 'USAGE')
      OR has_schema_privilege('pilot_worker', 'scale_runtime', 'CREATE') THEN
      RAISE EXCEPTION 'retired pilot_worker identity remains active or privileged';
    END IF;
    FOREACH table_name IN ARRAY ARRAY[
      'transformation_contract', 'worker_principal', 'worker_contract_binding', 'tenant_quota',
      'compute_job', 'compute_lineage', 'compute_artifact_lineage', 'transformation_cache',
      'compute_outbox', 'tenant_budget', 'compute_cost', 'audit_log', 'action_proposal',
      'action_review', 'action_review_revocation', 'read_receipt'
    ] LOOP
      FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
        IF has_table_privilege('pilot_worker', 'scale_runtime.' || table_name, privilege_name) THEN
          RAISE EXCEPTION 'retired pilot_worker retains % on %', privilege_name, table_name;
        END IF;
      END LOOP;
    END LOOP;
    FOREACH sequence_name IN ARRAY ARRAY['compute_cost_id_seq', 'audit_log_seq_seq'] LOOP
      FOREACH privilege_name IN ARRAY ARRAY['USAGE', 'SELECT', 'UPDATE'] LOOP
        IF has_sequence_privilege('pilot_worker', 'scale_runtime.' || sequence_name, privilege_name) THEN
          RAISE EXCEPTION 'retired pilot_worker retains % on sequence %', privilege_name, sequence_name;
        END IF;
      END LOOP;
    END LOOP;
    FOREACH function_signature IN ARRAY ARRAY[
      'worker_recover_expired_v1()',
      'worker_lease_next_v1(text,integer,text,text[],text[])',
      'worker_heartbeat_job_v1(text,text,text,integer)',
      'worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)',
      'worker_complete_job_v1(text,text,text,text,text[],text[])',
      'worker_fail_job_v1(text,text,text,text,text,integer)',
      'worker_complete_with_audit_v1(text,text,text,text,text[],text[],text,text,text)',
      'worker_fail_with_audit_v1(text,text,text,text,text,integer,text,text)',
      'resolve_worker_principal_v1(text,text)',
      'contract_maximum_cost_microusd_v1(jsonb,text)',
      'lease_compute_outbox(text,bigint,integer)',
      'mark_compute_outbox_published(text,text,text)',
      'publisher_mark_with_audit_v1(text,text,text,text,boolean)',
      'canonical_jsonb_v1(jsonb)',
      'append_service_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)'
    ] LOOP
      IF has_function_privilege('pilot_worker', 'scale_runtime.' || function_signature, 'EXECUTE') THEN
        RAISE EXCEPTION 'retired pilot_worker retains EXECUTE on %', function_signature;
      END IF;
    END LOOP;
  END IF;

  SELECT * INTO role_state FROM pg_roles WHERE rolname = 'pilot_publisher';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'required pilot_publisher role is missing';
  END IF;
  IF NOT role_state.rolcanlogin OR role_state.rolbypassrls OR role_state.rolsuper
    OR role_state.rolcreatedb OR role_state.rolcreaterole OR role_state.rolreplication
    OR role_state.rolinherit THEN
    RAISE EXCEPTION 'pilot_publisher retains unsafe role attributes';
  END IF;
  IF NOT has_schema_privilege('pilot_publisher', 'scale_runtime', 'USAGE')
    OR has_schema_privilege('pilot_publisher', 'scale_runtime', 'CREATE') THEN
    RAISE EXCEPTION 'pilot_publisher has unsafe schema privileges';
  END IF;
  IF NOT (
    has_function_privilege('pilot_publisher', 'scale_runtime.lease_compute_outbox(text,bigint,integer)', 'EXECUTE')
    AND has_function_privilege('pilot_publisher', 'scale_runtime.publisher_mark_with_audit_v1(text,text,text,text,boolean)', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'pilot_publisher is missing a required runtime privilege';
  END IF;

  FOREACH table_name IN ARRAY ARRAY[
    'transformation_contract', 'worker_principal', 'worker_contract_binding', 'tenant_quota',
    'compute_job', 'compute_lineage', 'compute_artifact_lineage', 'transformation_cache',
    'compute_outbox', 'tenant_budget', 'compute_cost', 'audit_log', 'action_proposal',
    'action_review', 'action_review_revocation', 'read_receipt'
  ] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF has_table_privilege('pilot_publisher', 'scale_runtime.' || table_name, privilege_name) THEN
        RAISE EXCEPTION 'pilot_publisher retains % on %', privilege_name, table_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH sequence_name IN ARRAY ARRAY['compute_cost_id_seq', 'audit_log_seq_seq'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['USAGE', 'SELECT', 'UPDATE'] LOOP
      IF has_sequence_privilege('pilot_publisher', 'scale_runtime.' || sequence_name, privilege_name) THEN
        RAISE EXCEPTION 'pilot_publisher retains % on sequence %', privilege_name, sequence_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH function_signature IN ARRAY ARRAY[
    'worker_recover_expired_v1()',
    'worker_lease_next_v1(text,integer,text,text[],text[])',
    'worker_heartbeat_job_v1(text,text,text,integer)',
    'worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)',
    'worker_complete_job_v1(text,text,text,text,text[],text[])',
    'worker_fail_job_v1(text,text,text,text,text,integer)',
    'worker_complete_with_audit_v1(text,text,text,text,text[],text[],text,text,text)',
    'worker_fail_with_audit_v1(text,text,text,text,text,integer,text,text)',
    'resolve_worker_principal_v1(text,text)',
    'contract_maximum_cost_microusd_v1(jsonb,text)',
    'mark_compute_outbox_published(text,text,text)',
    'canonical_jsonb_v1(jsonb)',
    'append_service_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)'
  ] LOOP
    IF has_function_privilege('pilot_publisher', 'scale_runtime.' || function_signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'pilot_publisher retains EXECUTE on %', function_signature;
    END IF;
  END LOOP;

  SELECT * INTO role_state FROM pg_roles WHERE rolname = 'pilot_metrics';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'required pilot_metrics role is missing';
  END IF;
  IF NOT role_state.rolcanlogin OR role_state.rolbypassrls OR role_state.rolsuper
    OR role_state.rolcreatedb OR role_state.rolcreaterole OR role_state.rolreplication
    OR role_state.rolinherit THEN
    RAISE EXCEPTION 'pilot_metrics retains unsafe role attributes';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members membership
    WHERE membership.member = (SELECT oid FROM pg_roles WHERE rolname = 'pilot_metrics')
       OR membership.roleid = (SELECT oid FROM pg_roles WHERE rolname = 'pilot_metrics')
  ) THEN
    RAISE EXCEPTION 'pilot_metrics retains an activatable role membership';
  END IF;
  IF NOT has_schema_privilege('pilot_metrics', 'scale_runtime', 'USAGE')
    OR has_schema_privilege('pilot_metrics', 'scale_runtime', 'CREATE') THEN
    RAISE EXCEPTION 'pilot_metrics schema privileges are not least-privilege';
  END IF;
  IF NOT (
    has_function_privilege('pilot_metrics', 'scale_runtime.metrics_job_state_counts_v1()', 'EXECUTE')
    AND has_function_privilege('pilot_metrics', 'scale_runtime.metrics_current_month_costs_v1()', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'pilot_metrics is missing an aggregate capability';
  END IF;
  FOREACH table_name IN ARRAY ARRAY[
    'transformation_contract', 'worker_principal', 'worker_contract_binding', 'tenant_quota',
    'compute_job', 'compute_lineage', 'compute_artifact_lineage', 'transformation_cache',
    'compute_outbox', 'tenant_budget', 'compute_cost', 'audit_log', 'action_proposal',
    'action_review', 'action_review_revocation', 'read_receipt'
  ] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF has_table_privilege('pilot_metrics', 'scale_runtime.' || table_name, privilege_name) THEN
        RAISE EXCEPTION 'pilot_metrics retains % on %', privilege_name, table_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH sequence_name IN ARRAY ARRAY['compute_cost_id_seq', 'audit_log_seq_seq'] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['USAGE', 'SELECT', 'UPDATE'] LOOP
      IF has_sequence_privilege('pilot_metrics', 'scale_runtime.' || sequence_name, privilege_name) THEN
        RAISE EXCEPTION 'pilot_metrics retains % on sequence %', privilege_name, sequence_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH function_signature IN ARRAY ARRAY[
    'worker_recover_expired_v1()',
    'worker_lease_next_v1(text,integer,text,text[],text[])',
    'worker_heartbeat_job_v1(text,text,text,integer)',
    'worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)',
    'worker_complete_job_v1(text,text,text,text,text[],text[])',
    'worker_fail_job_v1(text,text,text,text,text,integer)',
    'worker_complete_with_audit_v1(text,text,text,text,text[],text[],text,text,text)',
    'worker_fail_with_audit_v1(text,text,text,text,text,integer,text,text)',
    'resolve_worker_principal_v1(text,text)',
    'contract_maximum_cost_microusd_v1(jsonb,text)',
    'lease_compute_outbox(text,bigint,integer)',
    'mark_compute_outbox_published(text,text,text)',
    'publisher_mark_with_audit_v1(text,text,text,text,boolean)',
    'canonical_jsonb_v1(jsonb)',
    'append_service_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)'
  ] LOOP
    IF has_function_privilege('pilot_metrics', 'scale_runtime.' || function_signature, 'EXECUTE') THEN
      RAISE EXCEPTION 'pilot_metrics retains EXECUTE on %', function_signature;
    END IF;
  END LOOP;

  SELECT * INTO role_state FROM pg_roles WHERE rolname = 'pilot_api';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'required pilot_api role is missing';
  END IF;
  IF NOT role_state.rolcanlogin OR role_state.rolbypassrls OR role_state.rolsuper
    OR role_state.rolcreatedb OR role_state.rolcreaterole OR role_state.rolreplication
    OR role_state.rolinherit THEN
    RAISE EXCEPTION 'pilot_api retains unsafe role attributes';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members membership
    WHERE membership.member = (SELECT oid FROM pg_roles WHERE rolname = 'pilot_api')
       OR membership.roleid = (SELECT oid FROM pg_roles WHERE rolname = 'pilot_api')
  ) THEN
    RAISE EXCEPTION 'pilot_api retains an activatable role membership';
  END IF;
  IF NOT has_schema_privilege('pilot_api', 'scale_runtime', 'USAGE')
    OR has_schema_privilege('pilot_api', 'scale_runtime', 'CREATE') THEN
    RAISE EXCEPTION 'pilot_api schema privileges are not least-privilege';
  END IF;
  IF NOT (
    has_table_privilege('pilot_api', 'scale_runtime.compute_job', 'SELECT')
    AND has_function_privilege('pilot_api', 'scale_runtime.api_enqueue_compute_job_v1(text,text,text,text,text,text,text,text[],text,integer,integer)', 'EXECUTE')
    AND has_function_privilege('pilot_api', 'scale_runtime.api_record_action_proposal_v1(text,text,text,text,text,text,text,text,jsonb,timestamp with time zone)', 'EXECUTE')
    AND has_function_privilege('pilot_api', 'scale_runtime.api_append_audit_v1(text,text,text,text,text,text,jsonb,timestamp with time zone)', 'EXECUTE')
    AND has_function_privilege('pilot_api', 'scale_runtime.record_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamp with time zone)', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'pilot_api is missing a required bounded capability';
  END IF;
  FOREACH table_name IN ARRAY ARRAY[
    'transformation_contract', 'worker_principal', 'worker_contract_binding', 'tenant_quota',
    'compute_job', 'compute_lineage', 'compute_artifact_lineage', 'transformation_cache',
    'compute_outbox', 'tenant_budget', 'compute_cost', 'audit_log', 'action_proposal',
    'action_review', 'action_review_revocation', 'read_receipt'
  ] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF has_table_privilege('pilot_api', 'scale_runtime.' || table_name, privilege_name)
        AND NOT (table_name = 'compute_job' AND privilege_name = 'SELECT') THEN
        RAISE EXCEPTION 'pilot_api retains unexpected % on %', privilege_name, table_name;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (
    SELECT 1
    FROM pg_class sequence_row
    JOIN pg_namespace namespace_row ON namespace_row.oid = sequence_row.relnamespace
    WHERE namespace_row.nspname = 'scale_runtime'
      AND sequence_row.relkind = 'S'
      AND (
        has_sequence_privilege('pilot_api', sequence_row.oid, 'USAGE')
        OR has_sequence_privilege('pilot_api', sequence_row.oid, 'SELECT')
        OR has_sequence_privilege('pilot_api', sequence_row.oid, 'UPDATE')
      )
  ) THEN
    RAISE EXCEPTION 'pilot_api retains direct sequence privileges';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_proc function_row
    JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
    WHERE namespace_row.nspname = 'scale_runtime'
      AND has_function_privilege('pilot_api', function_row.oid, 'EXECUTE')
      AND function_row.proname NOT IN (
        'api_enqueue_compute_job_v1', 'api_record_action_proposal_v1',
        'api_append_audit_v1', 'record_read_receipt_v1'
      )
  ) THEN
    RAISE EXCEPTION 'pilot_api retains an unapproved scale_runtime function capability';
  END IF;

  SELECT * INTO role_state FROM pg_roles WHERE rolname = 'pilot_reviewer';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'required pilot_reviewer role is missing';
  END IF;
  IF NOT role_state.rolcanlogin OR role_state.rolbypassrls OR role_state.rolsuper
    OR role_state.rolcreatedb OR role_state.rolcreaterole OR role_state.rolreplication
    OR role_state.rolinherit THEN
    RAISE EXCEPTION 'pilot_reviewer retains unsafe role attributes';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members membership
    WHERE membership.member = (SELECT oid FROM pg_roles WHERE rolname = 'pilot_reviewer')
       OR membership.roleid = (SELECT oid FROM pg_roles WHERE rolname = 'pilot_reviewer')
  ) THEN
    RAISE EXCEPTION 'pilot_reviewer retains an activatable role membership';
  END IF;
  IF NOT has_schema_privilege('pilot_reviewer', 'scale_runtime', 'USAGE')
    OR has_schema_privilege('pilot_reviewer', 'scale_runtime', 'CREATE') THEN
    RAISE EXCEPTION 'pilot_reviewer schema privileges are not least-privilege';
  END IF;
  IF NOT (
    has_table_privilege('pilot_reviewer', 'scale_runtime.action_proposal', 'SELECT')
    AND has_table_privilege('pilot_reviewer', 'scale_runtime.action_review', 'SELECT')
    AND has_table_privilege('pilot_reviewer', 'scale_runtime.action_review_revocation', 'SELECT')
    AND has_function_privilege('pilot_reviewer', 'scale_runtime.record_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamp with time zone)', 'EXECUTE')
    AND has_function_privilege('pilot_reviewer', 'scale_runtime.reviewer_record_action_review_v1(text,text,text,text,text,text,text,timestamp with time zone,timestamp with time zone)', 'EXECUTE')
    AND has_function_privilege('pilot_reviewer', 'scale_runtime.reviewer_revoke_action_review_v1(text,bigint,text,text,timestamp with time zone)', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'pilot_reviewer is missing a required bounded capability';
  END IF;
  FOREACH table_name IN ARRAY ARRAY[
    'transformation_contract', 'worker_principal', 'worker_contract_binding', 'tenant_quota',
    'compute_job', 'compute_lineage', 'compute_artifact_lineage', 'transformation_cache',
    'compute_outbox', 'tenant_budget', 'compute_cost', 'audit_log', 'action_proposal',
    'action_review', 'action_review_revocation', 'read_receipt'
  ] LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
      IF has_table_privilege('pilot_reviewer', 'scale_runtime.' || table_name, privilege_name)
        AND NOT (
          privilege_name = 'SELECT'
          AND table_name IN ('action_proposal', 'action_review', 'action_review_revocation')
        ) THEN
        RAISE EXCEPTION 'pilot_reviewer retains unexpected % on %', privilege_name, table_name;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (
    SELECT 1
    FROM pg_class sequence_row
    JOIN pg_namespace namespace_row ON namespace_row.oid = sequence_row.relnamespace
    WHERE namespace_row.nspname = 'scale_runtime'
      AND sequence_row.relkind = 'S'
      AND (
        has_sequence_privilege('pilot_reviewer', sequence_row.oid, 'USAGE')
        OR has_sequence_privilege('pilot_reviewer', sequence_row.oid, 'SELECT')
        OR has_sequence_privilege('pilot_reviewer', sequence_row.oid, 'UPDATE')
      )
  ) THEN
    RAISE EXCEPTION 'pilot_reviewer retains direct sequence privileges';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_proc function_row
    JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
    WHERE namespace_row.nspname = 'scale_runtime'
      AND has_function_privilege('pilot_reviewer', function_row.oid, 'EXECUTE')
      AND function_row.proname NOT IN (
        'record_read_receipt_v1', 'reviewer_record_action_review_v1',
        'reviewer_revoke_action_review_v1'
      )
  ) THEN
    RAISE EXCEPTION 'pilot_reviewer retains an unapproved scale_runtime function capability';
  END IF;
END
$runtime_role_check$;

ROLLBACK;

SELECT json_build_object(
  'contract', 'pilot.tenant-isolation.v5',
  'roles', json_build_array(
    'pilot_api', 'pilot_reviewer', 'pilot_worker_node', 'pilot_worker_python',
    'pilot_worker_rust', 'pilot_worker_julia', 'pilot_publisher', 'pilot_metrics'
  ),
  'rlsEnabledTables', (
    SELECT count(*)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'scale_runtime' AND c.relrowsecurity
  ),
  'crossTenantRead', 'hidden',
  'crossTenantWrite', 'rejected',
  'actionProposalIsolation', 'passed',
  'actionReviewIsolation', 'passed',
  'readReceiptIsolation', 'passed',
  'reviewerProposalMutation', 'rejected',
  'apiCapabilityBoundary', 'passed',
  'reviewerCapabilityBoundary', 'passed',
  'setRoleProbeScope', 'acl-and-owner-path-only',
  'serviceIdentityEvidence', 'actual-login PostgreSQL regression',
  'runtimeRoleLeastPrivilege', 'passed',
  'metricsLeastPrivilege', 'passed',
  'transactionPersisted', false,
  'result', 'passed'
);
SQL
