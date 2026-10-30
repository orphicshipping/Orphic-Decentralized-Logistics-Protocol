# Pilot security review

> Historical checkpoint: image/schema/browser and integration statements below apply to this document’s recorded source. Current durable state/product/read implementations and current image/recovery requirements are summarized in the [platform map](../../../../docs/CURRENT-STATE.md) and [implementation register](../../../../docs/DOCUMENTATION-IMPLEMENTATION-2026-10-29.md). Earlier counts and source/service observations are not current qualification.

**Review date:** 27 October 2026

**Scope:** repository source, pilot APIs, PostgreSQL control plane, object envelope, Compose deployment, worker and outbox boundaries

**Decision:** **BLOCKED for real operational decisions**; the database-backed synthetic shadow services and Cloudflare R2 integration are implemented locally, while live R2 and identity resources remain unconfigured

## Verified controls

- Pilot APIs verify OIDC signature, issuer, audience, token age, subject, tenant claim, requested tenant, and required role. Local fixture tokens are rejected.
- The pilot profile disables the legacy fixture-session API. The shadow endpoint limits request bodies and always emits `HELD`, `UNADMITTED`, and `executed: false`.
- PostgreSQL schema `0005` adds tenant-scoped cache keys, 14 row-level policies, separate observation and artifact lineage, per-attempt lease fencing tokens, eight runtime service roles (four runtime-bound workers plus publisher, API, metrics, and reviewer), tenant quotas, cost budgets, hash-linked audit and read receipts, and exact-action proposal/review/revocation custody.
- The dedicated reviewer service accepts only verified `pilot:review` identities, reads scope/purpose from the stored proposal, supports append-only approval/refusal and revocation, and cannot mutate proposals.
- Object keys are tenant-prefixed. Results use authenticated AES-256-GCM envelopes, digest verification, object versioning, and governance retention.
- The observation-retention API requires a dedicated OIDC role, derives tenant and authority stamps server-side, bounds size/depth/node count, rejects nested tenant or authority confusion, validates the immutable object after write, and emits a constrained hash-linked audit event.
- Settlement jobs enter PostgreSQL with a server-controlled non-leaseable input gate. Tenant, job, idempotency key, request digest, and the pre-storage canonical envelope digest must match before activation; storage failures recover through the same idempotency key without exposing incomplete input to workers.
- Credential-bearing worker supervisors run as non-root with read-only roots and send lease-free jobs over dedicated Unix-domain socket volumes to separate per-runtime executor containers. Executors mount no secrets, have `network_mode: none`, accept one request at a time, and enforce CPU, memory, and process caps. A bounded root bootstrap binds a supervisor-owned mode-`0600` socket in a root-owned directory, then drops to distinct runtime UID/GID `10002` and verifies zero effective capabilities before accepting work. Every runtime kernel receives deadline cancellation with TERM-to-KILL process-group isolation. Neither supervisor nor executor can admit results.
- Workers refuse to lease until every transformation for their runtime matches its PostgreSQL specification digest, runtime, and immutable image digest, then lease only those bound contracts.
- Worker completion/failure, typed lineage, cache/outbox effects, and the hash-linked `compute.execute` audit commit in one database transaction; an audit failure rolls the transition back for safe content-addressed retry.
- Backups are encrypted and integrity checked. The restore path targets an isolated database and cannot overwrite the live service.
- The production dependency audit reports zero known vulnerabilities. Earlier source revisions built the app and all four runtime worker images; prior app, Node worker, and outbox supervision passed under non-root identities. The current six-image definition still requires a clean build and rehearsal.
- A clean PostgreSQL bootstrap creates eight runtime service roles, retires the shared legacy worker login, and schema `0005` declares 14 RLS policies. The retained behavioral probe exercises quota, action, audit, review, and read-receipt boundaries: it hides the covered cross-tenant reads, rejects the covered cross-tenant writes, and proves the reviewer cannot mutate proposals. It is not evidence that every `0005` table has been behaviorally exercised.

## Open findings

| Severity | Finding | Exposure | Required disposition |
|---|---|---|---|
| High | BuildKit dependency installation and bounded Rust/Julia image assembly are repaired, and the release pipeline now locks and scans the twin together with the platform app and four workers. The last non-root rehearsals found package ownership and Julia dependency declarations that are fixed in source; external registries now return 503, so the corrected simultaneous six-image lock does not exist. Registry scans, signatures, and promotion records also do not exist. | The locally proven bytes are not yet an approved deployable release. | When registry service recovers, rebuild from a reviewed clean commit, rehearse, lock, scan, sign, and push all six images. |
| High | Cloudflare R2 support, bucket-lock enforcement checks, provider-neutral backup, and recovery-bucket restore are implemented, but no Cloudflare account, buckets, lock rules, or scoped tokens are connected here. | Live app readiness and the full object recovery receipt remain unavailable. | Create the two private R2 buckets and separate scoped tokens, enable the documented lock rules, then retain successful R2 and full recovery receipts. |
| High | No real IdP, managed KMS/secret manager, hosted encrypted database, or external alert receiver is configured. | Local secrets and service boundaries are engineering fixtures. | Configure the selected providers and execute tenant-isolation, key-rotation, and alert-delivery tests. |
| High | A PostgreSQL-only dump/restore receipt was retained before schema `0005`; the current verifier now enforces schema `0005`, at least 15 control-plane tables, and the current transformation catalog, but has not yet produced a current-source receipt. The encrypted PostgreSQL plus R2 recovery-bucket exercise has also not run. | Current database recovery, object RPO/RTO, and end-to-end recovery remain unmeasured. | Run both current-source restore exercises and retain their receipts before the shadow pilot begins. |
| Blocker | Commercial source rights, named approvers, and approved thresholds are absent. | Real source ingestion and operational decisions have no authority. | Obtain documented rights and signed approval records; keep all current runs synthetic and held meanwhile. |

## Validation evidence

- `npm audit --omit=dev`: passed with zero known vulnerabilities after replacing `xlsx` and pinning patched PostCSS.
- Production Next.js standalone build: passed without external font access.
- OIDC, tenant boundary, encrypted object, immutability, held-decision, and container-metadata tests: passed.
- PostgreSQL 16 integration covered leases, typed lineage, tenant cache keys, cost retry accounting, audit/read chains, exact review refusal/revocation/status, outbox, and clean role bootstrap. Retained API/reviewer RLS evidence covers the quota/action/audit/review/read-receipt subset; a fresh full-policy exercise is pending for schema `0005`.
- Backup encryption/decryption and digest verification: passed.
- Historical commit `86e0f1ac242a` completed a clean-commit 10,000-job local measurement at 16,929.46 enqueues/second with 0.078 ms enqueue p95, retained every job, and verified its measured sources were unchanged. The queue and catalog have since changed, so this remains historical evidence rather than a current threshold.
- The synthetic Huron South / PE-HD-4360 shadow rehearsal passed and retained `HELD`, `UNADMITTED`, and `executed: false`.
- The R2 configuration boundary, encrypted-object behavior, external bucket-lock mode, provider-neutral snapshot, tamper refusal, conflict refusal, and idempotent restore tests passed.
- Earlier source revisions built the former five-image release (platform app plus four workers) and passed the Compose render; the R2-ready app and Node image were subsequently rebuilt. App, Node worker, and outbox supervision were exercised. The current release definition adds the twin as a sixth image. The current host-side Node fixture rehearsal covers all eighty-four Node catalog transformations, while immutable-image evidence still requires `pilot:rehearse-images` against a clean current-source six-image lock. The retained PostgreSQL-only recovery receipt predates schema `0005`.
- The current source passes the bounded Unix-domain executor protocol, credential/interface refusal, hard cancellation, descendant termination, and Compose topology tests. A clean immutable-image rehearsal of all four supervisor/executor pairs remains required.
- The BuildKit proxy/DNS/CA repair executed locally. In that earlier five-image release, single-payload Rust and Julia stages avoided VFS layer amplification, the locked Julia project precompiled, and all five image types built within the 32 GB workspace. The twin-inclusive six-image release still requires a current clean build and rehearsal.

This review does not grant production or commercial authority. Re-run it against the final image digests and hosted configuration.
