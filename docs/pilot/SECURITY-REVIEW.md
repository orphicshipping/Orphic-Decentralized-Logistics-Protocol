# Pilot security review

**Review date:** 26 October 2026

**Scope:** repository source, pilot APIs, PostgreSQL control plane, object envelope, Compose deployment, worker and outbox boundaries

**Decision:** **BLOCKED for real operational decisions**; the database-backed synthetic shadow services are locally rehearsed, while object storage remains blocked on an approved image mirror

## Verified controls

- Pilot APIs verify OIDC signature, issuer, audience, token age, subject, tenant claim, requested tenant, and required role. Local fixture tokens are rejected.
- The pilot profile disables the legacy fixture-session API. The shadow endpoint limits request bodies and always emits `HELD`, `UNADMITTED`, and `executed: false`.
- PostgreSQL schema `0002` adds tenant-scoped cache keys, row-level policies, distinct service roles, tenant quotas, cost budgets, and hash-linked audit records.
- Object keys are tenant-prefixed. Results use authenticated AES-256-GCM envelopes, digest verification, object versioning, and governance retention.
- Workers run as non-root in read-only containers with dropped capabilities, bounded timeouts/output, runtime-specific leases, retries, and dead letters. Workers cannot admit results.
- Backups are encrypted and integrity checked. The restore path targets an isolated database and cannot overwrite the live service.
- The production dependency audit reports zero known vulnerabilities. All five application/worker images built, and the app, Node worker, and outbox ran under their non-root service identity.
- A clean PostgreSQL bootstrap created all four service roles. An executed RLS probe hid cross-tenant reads and rejected cross-tenant writes across eight protected tables.

## Open findings

| Severity | Finding | Exposure | Required disposition |
|---|---|---|---|
| High | Local image content IDs exist, but registry manifest digests, vulnerability scans, signatures, and promotion records do not. | The locally proven bytes are not yet an approved deployable release. | Rebuild from the clean commit, scan, sign, and push all five images to the approved registry. |
| High | The pinned public Quay MinIO server and client artifacts reject anonymous pulls, and no approved mirror is configured. | App readiness, object backup, and the full recovery rehearsal cannot pass in this environment. | Mirror reviewed server/client images by digest or select a supported S3 provider, then run retention, versioning, encryption, backup, and restore checks. |
| High | No real IdP, managed KMS/secret manager, hosted encrypted database, or external alert receiver is configured. | Local secrets and service boundaries are engineering fixtures. | Configure the selected providers and execute tenant-isolation, key-rotation, and alert-delivery tests. |
| High | The isolated PostgreSQL dump/restore passed, but the encrypted PostgreSQL plus object-store recovery exercise remains blocked with object storage. | Object RPO/RTO and end-to-end recovery remain unmeasured. | Complete the full isolated restore exercise and retain its receipt before the shadow pilot begins. |
| Blocker | Commercial source rights, named approvers, and approved thresholds are absent. | Real source ingestion and operational decisions have no authority. | Obtain documented rights and signed approval records; keep all current runs synthetic and held meanwhile. |

## Validation evidence

- `npm audit --omit=dev`: passed with zero known vulnerabilities after replacing `xlsx` and pinning patched PostCSS.
- Production Next.js standalone build: passed without external font access.
- OIDC, tenant boundary, encrypted object, immutability, held-decision, and container-metadata tests: passed.
- PostgreSQL 16 integration: leases, lineage, tenant cache key, cost retry accounting, audit chain, outbox, clean role bootstrap, and executed RLS isolation passed.
- Backup encryption/decryption and digest verification: passed.
- All five local runtime images and the Compose render passed; app, Node worker, and outbox supervision were exercised. PostgreSQL-only isolated recovery passed.

This review does not grant production or commercial authority. Re-run it against the final image digests and hosted configuration.
