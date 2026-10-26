#!/usr/bin/env bash
set -euo pipefail

worker_password="$(cat /run/secrets/postgres_worker_password)"
publisher_password="$(cat /run/secrets/postgres_publisher_password)"
api_password="$(cat /run/secrets/postgres_api_password)"
metrics_password="$(cat /run/secrets/postgres_metrics_password)"

psql --set=ON_ERROR_STOP=1 --username "${POSTGRES_USER}" --dbname "${POSTGRES_DB}" \
  --set=worker_password="${worker_password}" \
  --set=publisher_password="${publisher_password}" \
  --set=api_password="${api_password}" \
  --set=metrics_password="${metrics_password}" <<'SQL'
CREATE ROLE pilot_worker LOGIN BYPASSRLS PASSWORD :'worker_password';
CREATE ROLE pilot_publisher LOGIN BYPASSRLS PASSWORD :'publisher_password';
CREATE ROLE pilot_api LOGIN PASSWORD :'api_password';
CREATE ROLE pilot_metrics LOGIN BYPASSRLS PASSWORD :'metrics_password';
SQL
