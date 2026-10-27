#!/usr/bin/env bash
set -euo pipefail

psql_connection=()
if [[ -n "${PILOT_ADMIN_DATABASE_URL_FILE:-}" ]]; then
  admin_database_url="$(cat "${PILOT_ADMIN_DATABASE_URL_FILE}")"
  database_ready=false
  for ((attempt = 1; attempt <= 120; attempt += 1)); do
    if pg_isready --dbname "${admin_database_url}" >/dev/null 2>&1; then
      database_ready=true
      break
    fi
    sleep 1
  done
  if [[ "${database_ready}" != true ]]; then
    printf 'PostgreSQL did not become ready for role reconciliation within 120 seconds.\n' >&2
    exit 1
  fi
  psql_connection=(--dbname "${admin_database_url}")
else
  psql_connection=(--username "${POSTGRES_USER:?POSTGRES_USER is required}" --dbname "${POSTGRES_DB:?POSTGRES_DB is required}")
fi

ensure_login_role() {
  local role_name="$1"
  local password_file="$2"
  local rls_attribute="$3"
  local role_password
  role_password="$(cat "${password_file}")"

  case "${rls_attribute}" in
    BYPASSRLS|NOBYPASSRLS) ;;
    *) printf 'Unsupported role RLS attribute: %s\n' "${rls_attribute}" >&2; return 1 ;;
  esac

  psql --set=ON_ERROR_STOP=1 "${psql_connection[@]}" \
    --set=role_name="${role_name}" \
    --set=role_password="${role_password}" \
    --set=rls_attribute="${rls_attribute}" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'role_name')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role_name')
\gexec
SELECT format(
  'ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT %s PASSWORD %L',
  :'role_name', :'rls_attribute', :'role_password'
)
\gexec
SELECT format('REVOKE %I FROM %I', granted.rolname, member.rolname)
FROM pg_auth_members membership
JOIN pg_roles granted ON granted.oid = membership.roleid
JOIN pg_roles member ON member.oid = membership.member
WHERE member.rolname = :'role_name' OR granted.rolname = :'role_name'
\gexec
SQL
}

worker_runtimes=(node python rust julia)
for runtime in "${worker_runtimes[@]}"; do
  ensure_login_role \
    "pilot_worker_${runtime}" \
    "/run/secrets/postgres_worker_${runtime}_password" \
    NOBYPASSRLS
done

ensure_login_role pilot_publisher /run/secrets/postgres_publisher_password NOBYPASSRLS
ensure_login_role pilot_api /run/secrets/postgres_api_password NOBYPASSRLS
ensure_login_role pilot_metrics /run/secrets/postgres_metrics_password NOBYPASSRLS
ensure_login_role pilot_reviewer /run/secrets/postgres_reviewer_password NOBYPASSRLS

# Retire the shared legacy worker identity during an in-place upgrade. Runtime
# services use distinct logins so the database can bind a session to one
# runtime rather than trusting a caller-supplied runtime label.
psql --set=ON_ERROR_STOP=1 "${psql_connection[@]}" <<'SQL'
SELECT format('ALTER ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS', 'pilot_worker')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_worker')
\gexec
SELECT format('REVOKE %I FROM %I', granted.rolname, member.rolname)
FROM pg_auth_members membership
JOIN pg_roles granted ON granted.oid = membership.roleid
JOIN pg_roles member ON member.oid = membership.member
WHERE member.rolname = 'pilot_worker' OR granted.rolname = 'pilot_worker'
\gexec
SQL
