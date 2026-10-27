#!/usr/bin/env bash
# Disposable hosted-CI services only. Runtime passwords below belong to synthetic
# test principals; these resources contain no customer or production data.
set -euo pipefail
: "${PGPASSWORD:?Set the disposable CI PostgreSQL password.}"

psql --host "${PGHOST:-127.0.0.1}" --port "${PGPORT:-55432}" \
  --username "${PGUSER:-closure}" --dbname "${PGDATABASE:-ledger_rehearsal}" \
  --set ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE service text;
BEGIN
  FOREACH service IN ARRAY ARRAY['pilot_api','pilot_metrics','pilot_publisher','pilot_reviewer',
    'pilot_worker_node','pilot_worker_python','pilot_worker_rust','pilot_worker_julia']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = service) THEN
      EXECUTE format('CREATE ROLE %I LOGIN NOINHERIT', service);
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pilot_worker') THEN
    CREATE ROLE pilot_worker NOLOGIN NOINHERIT;
  END IF;
END $$;
SELECT format('CREATE DATABASE %I', name)
FROM unnest(ARRAY['ledger_api_rehearsal','ledger_replay_rehearsal','ledger_catalog_rehearsal','ledger_acquire_rehearsal',
  'ledger_product_rehearsal','ledger_temporal_rehearsal','ledger_read_recovery_rehearsal']) AS name
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = name)
\gexec
SQL

docker run -d --name closure-ci-s3 -p 127.0.0.1:59000:8333 \
  --tmpfs /data:size=256m \
  chrislusf/seaweedfs:3.97@sha256:bb05d66d2963b1cc48073190781c3dd29e2c4c88a2ae2986bf58e38c86d89c6e \
  server -dir=/data -s3 -master.volumeSizeLimitMB=1 -volume.max=128 \
  -ip=127.0.0.1 -ip.bind=0.0.0.0 >/dev/null
for attempt in {1..30}; do
  if curl --fail --silent --output /dev/null http://127.0.0.1:59000/; then exit 0; fi
  sleep 1
done
docker logs --tail 40 closure-ci-s3
exit 1
