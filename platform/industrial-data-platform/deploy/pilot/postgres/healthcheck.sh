#!/usr/bin/env sh
set -eu

pg_isready -U pilot_admin -d pilot >/dev/null
role_count="$(psql -U pilot_admin -d pilot -Atqc "SELECT count(*) FROM pg_roles WHERE rolname IN ('pilot_worker','pilot_publisher','pilot_api','pilot_metrics','pilot_reviewer')")"
test "${role_count}" = 5
