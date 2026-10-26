# Pilot security review

**Review date:** 26 October 2026

**Scope:** repository source, pilot APIs, PostgreSQL control plane, object envelope, Compose deployment, worker and outbox boundaries

**Decision:** **BLOCKED for real operational decisions**; the database-backed synthetic shadow services and Cloudflare R2 integration are implemented locally, while live R2 and identity resources remain unconfigured

## Verified controls

- Pilot APIs verify OIDC signature, issuer, audience, token age, subject, tenant claim, requested tenant, and required role. Local fixture tokens are rejected.
- The pilot profile disables the legacy fixture-session API. The shadow endpoint limits request bodies and always emits `HELD`, `UNADMITTED`, and `executed: false`.
- PostgreSQL schema `0003` adds tenant-scoped cache keys, row-level policies, distinct service roles, tenant quotas, cost budgets, hash-linked audit records, and exact-action proposal/review custody.
- Object keys are tenant-prefixed. Results use authenticated AES-256-GCM envelopes, digest verification, object versioning, and governance retention.
- Workers run as non-root in read-only containers with dropped capabilities, bounded timeouts/output, runtime-specific leases, retries, and dead letters. Workers cannot admit results.
- Backups are encrypted and integrity checked. The restore path targets an isolated database and cannot overwrite the live service.
- The production dependency audit reports zero known vulnerabilities. All five application/worker images built, and the app, Node worker, and outbox ran under their non-root service identity.
- A clean PostgreSQL bootstrap created all four service roles. An executed RLS probe hid cross-tenant reads and rejected cross-tenant writes across eight protected tables.

## Open findings

| Severity | Finding | Exposure | Required disposition |
|---|---|---|---|
| High | Prior local image content IDs exist and direct pinned-container `npm ci` passes, but clean BuildKit runs fail in npm's exit handler at the same 127-second boundary; registry manifest digests, vulnerability scans, signatures, and promotion records do not exist. | The locally proven bytes are not yet an approved deployable release. | Resolve or move the retained BuildKit-specific installer failure to hosted CI, then build, scan, sign, and push all five images to the approved registry. |
| High | Cloudflare R2 support, bucket-lock enforcement checks, provider-neutral backup, and recovery-bucket restore are implemented, but no Cloudflare account, buckets, lock rules, or scoped tokens are connected here. | Live app readiness and the full object recovery receipt remain unavailable. | Create the two private R2 buckets and separate scoped tokens, enable the documented lock rules, then retain successful R2 and full recovery receipts. |
| High | No real IdP, managed KMS/secret manager, hosted encrypted database, or external alert receiver is configured. | Local secrets and service boundaries are engineering fixtures. | Configure the selected providers and execute tenant-isolation, key-rotation, and alert-delivery tests. |
| High | The isolated PostgreSQL dump/restore passed, but the encrypted PostgreSQL plus R2 recovery-bucket exercise has not run. | Object RPO/RTO and end-to-end recovery remain unmeasured. | Complete the full isolated restore exercise and retain its receipt before the shadow pilot begins. |
| Blocker | Commercial source rights, named approvers, and approved thresholds are absent. | Real source ingestion and operational decisions have no authority. | Obtain documented rights and signed approval records; keep all current runs synthetic and held meanwhile. |

## Validation evidence

- `npm audit --omit=dev`: passed with zero known vulnerabilities after replacing `xlsx` and pinning patched PostCSS.
- Production Next.js standalone build: passed without external font access.
- OIDC, tenant boundary, encrypted object, immutability, held-decision, and container-metadata tests: passed.
- PostgreSQL 16 integration: leases, lineage, tenant cache key, cost retry accounting, audit chain, outbox, clean role bootstrap, and executed RLS isolation passed.
- Backup encryption/decryption and digest verification: passed.
- The clean-commit 10,000-job local measurement completed at 16,929.46 enqueues/second with 0.078 ms enqueue p95, retained every job, and verified its measured sources were unchanged; these are observations, not approved thresholds.
- The synthetic Huron South / PE-HD-4360 shadow rehearsal passed and retained `HELD`, `UNADMITTED`, and `executed: false`.
- The R2 configuration boundary, encrypted-object behavior, external bucket-lock mode, provider-neutral snapshot, tamper refusal, conflict refusal, and idempotent restore tests passed.
- All five local runtime images and the Compose render passed; the R2-ready app and Node image rebuilt successfully. App, Node worker, and outbox supervision were exercised. PostgreSQL-only isolated recovery passed.
- The clean-commit release attempts, passing direct pinned-container control, and BuildKit-specific npm blocker are retained in `evidence/pilot-release-build-attempt.json`.

This review does not grant production or commercial authority. Re-run it against the final image digests and hosted configuration.
