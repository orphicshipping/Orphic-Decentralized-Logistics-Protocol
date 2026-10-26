# Commercial pilot deployment

This package deploys a single-corridor, single-commodity shadow pilot. It cannot book freight, admit observations, or deliver a customer decision. The append-only journal remains the only evidence authority.

## Build and lock images

```bash
cp deploy/pilot/.env.pilot.example deploy/pilot/.env.pilot
scripts/create-pilot-secrets.sh
set -a; source deploy/pilot/.env.pilot; set +a
npm run pilot:images
set -a; source deploy/pilot/.image-digests.env; set +a
```

`pilot:images` records the local content IDs in the ignored `image-lock.json` and generates an ignored Compose override that removes build instructions. Push images to an approved registry and replace local content IDs with registry manifest digests before a remote deployment.

## Install and start

```bash
docker compose -f deploy/pilot/compose.yml up -d postgres minio
docker compose -f deploy/pilot/compose.yml --profile setup run --rm install
docker compose -f deploy/pilot/compose.yml -f deploy/pilot/compose.images.yml up -d
```

The published port is `4317`. PostgreSQL, MinIO, workers, the outbox publisher, and Prometheus stay on the internal network. OIDC is the only accepted pilot identity. Legacy fixture-token APIs return `404` when `PILOT_DEPLOYMENT=true`.

## Storage

- PostgreSQL 16 retains coordination, tenant quotas, lineage, cost, audit, and outbox state.
- Row-level policies use `app.tenant_id`; worker and publisher identities have narrowly assigned bypass roles.
- MinIO keeps versioned, object-locked results for the configured retention period.
- Every result is encrypted with AES-256-GCM before upload. The tenant prefix, plaintext digest, IV, and authentication tag are bound to the retained envelope.
- Host volumes require encrypted disks in the deployment environment. Application encryption does not replace host or managed-volume encryption.

## Operations

Run `npm run pilot:backup` for an encrypted PostgreSQL and object snapshot. Run `npm run pilot:restore -- BACKUP.tar.enc` for an isolated PostgreSQL restore rehearsal. The restore command never targets the live database.

Prometheus reads `/api/pilot/metrics` with a secret bearer token. Alerts cover dead letters, queue saturation, and the proposed monthly cost warning. Supply the metrics to the organization alert receiver before declaring operations ready.

`pilot:restore` restores both PostgreSQL and the object snapshot on an isolated internal Docker network, compares retained object counts, and publishes no ports. Keep its JSON receipt with the encrypted-backup manifest and final image lock.
