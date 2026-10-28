#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_file="${repo_root}/deploy/pilot/compose.yml"

# Keep API/reviewer/metrics grants, current catalog identities, PUBLIC/column
# ACLs and tenant RLS aligned with the full restore gate. Its receipt is an
# intermediate preflight; only the isolation receipt below is published.
capability_sql="$(bash "${repo_root}/scripts/verify-pilot-postgres-restore.sh" --emit-validation-sql)"
docker compose -f "${compose_file}" exec -T postgres psql \
  --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 \
  --username pilot_admin --dbname pilot --command "${capability_sql}" >/dev/null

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
  worker_roles text[] := ARRAY['pilot_worker_node','pilot_worker_python','pilot_worker_rust','pilot_worker_julia'];
  runtime_role text;
  role_state record;
  expected_functions text[];
  signature text;
BEGIN
  -- The shared gate above owns API/reviewer/metrics capability policy. The
  -- supervisor and publisher additionally have their narrower exact grants.
  -- Enumerate every installed relation/sequence/function so temporal, product
  -- and future schema additions cannot escape a stale table-name list.
  FOREACH runtime_role IN ARRAY worker_roles || ARRAY['pilot_publisher','pilot_worker'] LOOP
    SELECT * INTO role_state FROM pg_roles WHERE rolname=runtime_role;
    IF NOT FOUND THEN
      IF runtime_role='pilot_worker' THEN CONTINUE; END IF;
      RAISE EXCEPTION 'required runtime role % is missing',runtime_role;
    END IF;
    IF role_state.rolcanlogin IS DISTINCT FROM (runtime_role<>'pilot_worker')
      OR role_state.rolbypassrls OR role_state.rolsuper OR role_state.rolcreatedb
      OR role_state.rolcreaterole OR role_state.rolreplication OR role_state.rolinherit
    THEN RAISE EXCEPTION 'runtime role % retains unsafe role attributes',runtime_role; END IF;
    IF has_schema_privilege(runtime_role,'scale_runtime','USAGE') IS DISTINCT FROM (runtime_role<>'pilot_worker')
      OR has_schema_privilege(runtime_role,'scale_runtime','CREATE')
    THEN RAISE EXCEPTION 'runtime role % has unsafe schema privileges',runtime_role; END IF;

    IF EXISTS(
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='scale_runtime' AND c.relkind IN ('r','p','v','m','f') AND (
        has_table_privilege(runtime_role,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
        (has_table_privilege(runtime_role,c.oid,'SELECT') AND NOT
          (runtime_role=ANY(worker_roles) AND c.relname IN ('transformation_contract','worker_contract_binding')))
      )
    ) THEN RAISE EXCEPTION 'runtime role % retains unapproved direct table access',runtime_role; END IF;
    IF runtime_role=ANY(worker_roles) AND NOT (
      has_table_privilege(runtime_role,'scale_runtime.transformation_contract','SELECT') AND
      has_table_privilege(runtime_role,'scale_runtime.worker_contract_binding','SELECT')
    ) THEN RAISE EXCEPTION 'runtime role % is missing a required catalog read',runtime_role; END IF;
    IF runtime_role=ANY(worker_roles) AND NOT (
      SELECT relrowsecurity FROM pg_class WHERE oid='scale_runtime.worker_contract_binding'::regclass
    ) THEN RAISE EXCEPTION 'runtime role % lost worker binding RLS',runtime_role; END IF;
    IF EXISTS(
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='scale_runtime' AND c.relkind='S'
        AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(runtime_role,c.oid,'USAGE,SELECT,UPDATE') ELSE false END
    ) THEN RAISE EXCEPTION 'runtime role % retains direct sequence access',runtime_role; END IF;

    expected_functions:=CASE
      WHEN runtime_role=ANY(worker_roles) THEN ARRAY[
        'scale_runtime.worker_lease_next_v1(text,integer,text,text[],text[])',
        'scale_runtime.worker_heartbeat_job_v1(text,text,text,integer)',
        'scale_runtime.worker_record_cost_v1(text,text,integer,text,text,text,bigint,bigint)',
        'scale_runtime.worker_complete_with_audit_v1(text,text,text,text,text[],text[],text,text,text)',
        'scale_runtime.worker_fail_with_audit_v1(text,text,text,text,text,integer,text,text)'
      ]
      WHEN runtime_role='pilot_publisher' THEN ARRAY[
        'scale_runtime.lease_compute_outbox(text,bigint,integer)',
        'scale_runtime.publisher_mark_with_audit_v1(text,text,text,text,boolean)'
      ]
      ELSE ARRAY[]::text[] END;
    FOREACH signature IN ARRAY expected_functions LOOP
      IF NOT EXISTS(
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE p.oid=to_regprocedure(signature) AND p.prosecdef AND p.proowner=n.nspowner
          AND coalesce(p.proconfig @> ARRAY[CASE
            -- The retained legacy leasing function has the fixed, owner-only
            -- schema on its path. Runtime schema CREATE remains forbidden.
            WHEN signature='scale_runtime.lease_compute_outbox(text,bigint,integer)'
              THEN 'search_path=pg_catalog, scale_runtime'
            ELSE 'search_path=pg_catalog' END],false)
          AND has_function_privilege(runtime_role,p.oid,'EXECUTE')
      ) THEN RAISE EXCEPTION 'runtime role % is missing an exact hardened capability %',runtime_role,signature; END IF;
    END LOOP;
    IF EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='scale_runtime' AND has_function_privilege(runtime_role,p.oid,'EXECUTE')
        AND NOT EXISTS(SELECT 1 FROM unnest(expected_functions) e WHERE to_regprocedure(e)=p.oid)
    ) THEN RAISE EXCEPTION 'runtime role % retains an unapproved exact function capability',runtime_role; END IF;
  END LOOP;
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
