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

SET LOCAL ROLE pilot_api;
SET LOCAL app.tenant_id = 'pilot-huron-south';

DO $check$
DECLARE
  own_rows integer;
  other_rows integer;
  own_actions integer;
  other_actions integer;
  rejected boolean := false;
  action_rejected boolean := false;
BEGIN
  SELECT count(*) INTO own_rows
  FROM scale_runtime.tenant_quota
  WHERE tenant_id = 'pilot-huron-south';

  SELECT count(*) INTO other_rows
  FROM scale_runtime.tenant_quota
  WHERE tenant_id = 'isolation-probe-other';

  IF own_rows <> 1 OR other_rows <> 0 THEN
    RAISE EXCEPTION 'tenant read isolation failed: own=%, other=%', own_rows, other_rows;
  END IF;

  INSERT INTO scale_runtime.action_proposal
    (action_digest, tenant_id, action_type, resource, scope, purpose, input_digest,
     requested_by, requested_at, payload)
  VALUES
    (repeat('c', 64), 'pilot-huron-south', 'shadow.evaluate', 'shadow/own',
     'corridor:huron-south', 'isolation-probe', repeat('d', 64), 'probe', clock_timestamp(), '{}'::jsonb)
  ON CONFLICT (action_digest) DO NOTHING;

  SELECT count(*) INTO own_actions FROM scale_runtime.action_proposal
  WHERE tenant_id = 'pilot-huron-south';
  SELECT count(*) INTO other_actions FROM scale_runtime.action_proposal
  WHERE tenant_id = 'isolation-probe-other';
  IF own_actions <> 1 OR other_actions <> 0 THEN
    RAISE EXCEPTION 'action read isolation failed: own=%, other=%', own_actions, other_actions;
  END IF;

  BEGIN
    INSERT INTO scale_runtime.action_proposal
      (action_digest, tenant_id, action_type, resource, scope, purpose, input_digest,
       requested_by, requested_at, payload)
    VALUES
      (repeat('e', 64), 'isolation-probe-other', 'shadow.evaluate', 'shadow/cross-tenant',
       'corridor:other', 'isolation-probe', repeat('f', 64), 'probe', clock_timestamp(), '{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN
    action_rejected := true;
  END;

  IF NOT action_rejected THEN
    RAISE EXCEPTION 'cross-tenant action write was not rejected';
  END IF;

  BEGIN
    INSERT INTO scale_runtime.audit_log
      (tenant_id, actor_id, service_id, action, resource, outcome, detail,
       previous_hash, event_hash, occurred_at)
    VALUES
      ('isolation-probe-other', 'probe', 'pilot-api', 'isolation.probe', 'audit_log',
       'denied', '{}'::jsonb, repeat('0', 64), repeat('1', 64), clock_timestamp());
  EXCEPTION WHEN insufficient_privilege THEN
    rejected := true;
  END;

  IF NOT rejected THEN
    RAISE EXCEPTION 'cross-tenant write was not rejected';
  END IF;
END
$check$;

RESET ROLE;
ROLLBACK;

SELECT json_build_object(
  'contract', 'pilot.tenant-isolation.v2',
  'role', 'pilot_api',
  'rlsEnabledTables', (
    SELECT count(*)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'scale_runtime' AND c.relrowsecurity
  ),
  'crossTenantRead', 'hidden',
  'crossTenantWrite', 'rejected',
  'actionProposalIsolation', 'passed',
  'transactionPersisted', false,
  'result', 'passed'
);
SQL
