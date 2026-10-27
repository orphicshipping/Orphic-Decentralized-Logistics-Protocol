#!/usr/bin/env bash
set -euo pipefail

worker_password="$(cat /run/secrets/postgres_worker_password)"
publisher_password="$(cat /run/secrets/postgres_publisher_password)"
api_password="$(cat /run/secrets/postgres_api_password)"
metrics_password="$(cat /run/secrets/postgres_metrics_password)"
reviewer_password="$(cat /run/secrets/postgres_reviewer_password)"

psql --set=ON_ERROR_STOP=1 --username "${POSTGRES_USER}" --dbname "${POSTGRES_DB}" \
  --set=worker_password="${worker_password}" \
  --set=publisher_password="${publisher_password}" \
  --set=api_password="${api_password}" \
  --set=metrics_password="${metrics_password}" \
  --set=reviewer_password="${reviewer_password}" <<'SQL'
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_worker') THEN
    CREATE ROLE pilot_worker LOGIN BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_publisher') THEN
    CREATE ROLE pilot_publisher LOGIN BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_api') THEN
    CREATE ROLE pilot_api LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_metrics') THEN
    CREATE ROLE pilot_metrics LOGIN BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_reviewer') THEN
    CREATE ROLE pilot_reviewer LOGIN;
  END IF;
END
$roles$;

ALTER ROLE pilot_worker PASSWORD :'worker_password';
ALTER ROLE pilot_publisher PASSWORD :'publisher_password';
ALTER ROLE pilot_api PASSWORD :'api_password';
ALTER ROLE pilot_metrics PASSWORD :'metrics_password';
ALTER ROLE pilot_reviewer PASSWORD :'reviewer_password';
SQL
