#!/usr/bin/env sh
set -eu

pg_isready -U pilot_admin -d pilot >/dev/null
role_state="$(psql -U pilot_admin -d pilot -Atqc "
  WITH required(role_name) AS (
    VALUES
      ('pilot_worker_node'), ('pilot_worker_python'), ('pilot_worker_rust'), ('pilot_worker_julia'),
      ('pilot_publisher'), ('pilot_api'), ('pilot_metrics'), ('pilot_reviewer')
  )
  SELECT
    count(role.rolname)::text || '|' ||
    count(*) FILTER (
      WHERE role.rolname IN (
        'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust', 'pilot_worker_julia',
        'pilot_publisher'
      )
      AND role.rolcanlogin
      AND NOT role.rolbypassrls
      AND NOT role.rolsuper
      AND NOT role.rolcreatedb
      AND NOT role.rolcreaterole
      AND NOT role.rolreplication
      AND NOT role.rolinherit
    )::text || '|' ||
    count(*) FILTER (
      WHERE role.rolname = 'pilot_metrics'
        AND role.rolcanlogin AND NOT role.rolbypassrls
        AND NOT role.rolsuper AND NOT role.rolcreatedb AND NOT role.rolcreaterole
        AND NOT role.rolreplication AND NOT role.rolinherit
    )::text || '|' ||
    count(*) FILTER (
      WHERE role.rolname IN ('pilot_api', 'pilot_reviewer')
        AND role.rolcanlogin AND NOT role.rolbypassrls
        AND NOT role.rolsuper AND NOT role.rolcreatedb AND NOT role.rolcreaterole
        AND NOT role.rolreplication AND NOT role.rolinherit
    )::text || '|' ||
    CASE WHEN NOT EXISTS (
      SELECT 1
      FROM pg_auth_members membership
      JOIN pg_roles member ON member.oid = membership.member
      JOIN pg_roles granted ON granted.oid = membership.roleid
      WHERE member.rolname IN (
        'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust', 'pilot_worker_julia',
        'pilot_publisher', 'pilot_api', 'pilot_metrics', 'pilot_reviewer'
      )
      OR granted.rolname IN (
        'pilot_worker', 'pilot_worker_node', 'pilot_worker_python', 'pilot_worker_rust', 'pilot_worker_julia',
        'pilot_publisher', 'pilot_api', 'pilot_metrics', 'pilot_reviewer'
      )
    ) THEN '1' ELSE '0' END || '|' ||
    CASE WHEN NOT EXISTS (
      SELECT 1 FROM pg_roles legacy
      WHERE legacy.rolname = 'pilot_worker'
        AND (
          legacy.rolcanlogin OR legacy.rolbypassrls OR legacy.rolsuper OR legacy.rolcreatedb
          OR legacy.rolcreaterole OR legacy.rolreplication OR legacy.rolinherit
        )
    ) THEN '1' ELSE '0' END
  FROM required
  LEFT JOIN pg_roles role ON role.rolname = required.role_name
")"
test "${role_state}" = "8|5|1|2|1|1"
