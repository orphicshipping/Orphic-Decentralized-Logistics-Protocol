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

SET LOCAL ROLE pilot_api;
SET LOCAL app.tenant_id = 'pilot-huron-south';

DO $check$
DECLARE
  own_rows integer;
  other_rows integer;
  rejected boolean := false;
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
  'contract', 'pilot.tenant-isolation.v1',
  'role', 'pilot_api',
  'rlsEnabledTables', (
    SELECT count(*)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'scale_runtime' AND c.relrowsecurity
  ),
  'crossTenantRead', 'hidden',
  'crossTenantWrite', 'rejected',
  'transactionPersisted', false,
  'result', 'passed'
);
SQL
