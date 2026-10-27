# Pilot security review

**Review date:** 27 October 2026

**Scope:** repository source, pilot APIs, PostgreSQL control plane, object envelope, Compose deployment, worker and outbox boundaries

**Decision:** **BLOCKED for real operational decisions**; the database-backed synthetic shadow services and Cloudflare R2 integration are implemented locally, while live R2 and identity resources remain unconfigured

## Verified controls

- Pilot APIs verify OIDC signature, issuer, audience, token age, subject, tenant claim, requested tenant, and required role. Local fixture tokens are rejected.
- The pilot profile disables the legacy fixture-session API. The shadow endpoint limits request bodies and always emits `HELD`, `UNADMITTED`, and `executed: false`.
- PostgreSQL schema `0004` adds tenant-scoped cache keys, 12 row-level policies, five distinct service roles, tenant quotas, cost budgets, hash-linked audit and read receipts, and exact-action proposal/review/revocation custody.
- The dedicated reviewer service accepts only verified `pilot:review` identities, reads scope/purpose from the stored proposal, supports append-only approval/refusal and revocation, and cannot mutate proposals.
- Object keys are tenant-prefixed. Results use authenticated AES-256-GCM envelopes, digest verification, object versioning, and governance retention.
- Workers run as non-root in read-only containers with dropped capabilities, bounded timeouts/output, runtime-specific leases, retries, and dead letters. Workers cannot admit results.
- Backups are encrypted and integrity checked. The restore path targets an isolated database and cannot overwrite the live service.
- The production dependency audit reports zero known vulnerabilities. The app and all four runtime worker images build locally; prior app, Node worker, and outbox supervision passed under non-root identities.
- A clean PostgreSQL bootstrap creates five service roles. An executed RLS probe hid cross-tenant reads and rejected cross-tenant writes across 12 protected tables, and proved the reviewer cannot mutate proposals.

## Open findings

| Severity | Finding | Exposure | Required disposition |
|---|---|---|---|
| High | BuildKit dependency installation and bounded Rust/Julia image assembly are repaired, and every image path built locally. The last non-root rehearsals found package ownership and Julia dependency declarations that are fixed in source; external registries now return 503, so the corrected simultaneous five-image lock does not exist. Registry scans, signatures, and promotion records also do not exist. | The locally proven bytes are not yet an approved deployable release. | When registry service recovers, rebuild from a reviewed clean commit, rehearse, lock, scan, sign, and push all five images. |
| High | Cloudflare R2 support, bucket-lock enforcement checks, provider-neutral backup, and recovery-bucket restore are implemented, but no Cloudflare account, buckets, lock rules, or scoped tokens are connected here. | Live app readiness and the full object recovery receipt remain unavailable. | Create the two private R2 buckets and separate scoped tokens, enable the documented lock rules, then retain successful R2 and full recovery receipts. |
| High | No real IdP, managed KMS/secret manager, hosted encrypted database, or external alert receiver is configured. | Local secrets and service boundaries are engineering fixtures. | Configure the selected providers and execute tenant-isolation, key-rotation, and alert-delivery tests. |
| High | The isolated PostgreSQL dump/restore passed, but the encrypted PostgreSQL plus R2 recovery-bucket exercise has not run. | Object RPO/RTO and end-to-end recovery remain unmeasured. | Complete the full isolated restore exercise and retain its receipt before the shadow pilot begins. |
| Blocker | Commercial source rights, named approvers, and approved thresholds are absent. | Real source ingestion and operational decisions have no authority. | Obtain documented rights and signed approval records; keep all current runs synthetic and held meanwhile. |

## Validation evidence

- `npm audit --omit=dev`: passed with zero known vulnerabilities after replacing `xlsx` and pinning patched PostCSS.
- Production Next.js standalone build: passed without external font access.
- OIDC, tenant boundary, encrypted object, immutability, held-decision, and container-metadata tests: passed.
- PostgreSQL 16 integration: leases, lineage, tenant cache key, cost retry accounting, audit/read chains, exact review refusal/revocation/status, outbox, clean role bootstrap, and executed API/reviewer RLS isolation passed.
- Backup encryption/decryption and digest verification: passed.
- The clean-commit 10,000-job local measurement completed at 16,929.46 enqueues/second with 0.078 ms enqueue p95, retained every job, and verified its measured sources were unchanged; these are observations, not approved thresholds.
- The synthetic Huron South / PE-HD-4360 shadow rehearsal passed and retained `HELD`, `UNADMITTED`, and `executed: false`.
- The R2 configuration boundary, encrypted-object behavior, external bucket-lock mode, provider-neutral snapshot, tamper refusal, conflict refusal, and idempotent restore tests passed.
- All five local runtime images and the Compose render passed; the R2-ready app and Node image rebuilt successfully. App, Node worker, and outbox supervision were exercised. PostgreSQL-only isolated recovery passed.
- The BuildKit proxy/DNS/CA repair executed locally. Single-payload Rust and Julia stages avoid VFS layer amplification; the locked Julia project precompiled and all five image types built within the 32 GB workspace.

This review does not grant production or commercial authority. Re-run it against the final image digests and hosted configuration.
