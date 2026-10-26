# Pilot security review

**Review date:** 26 October 2026

**Scope:** repository source, pilot APIs, PostgreSQL control plane, object envelope, Compose deployment, worker and outbox boundaries

**Decision:** **BLOCKED for real operational decisions**; suitable only for the synthetic shadow rehearsal after the image build succeeds

## Verified controls

- Pilot APIs verify OIDC signature, issuer, audience, token age, subject, tenant claim, requested tenant, and required role. Local fixture tokens are rejected.
- The pilot profile disables the legacy fixture-session API. The shadow endpoint limits request bodies and always emits `HELD`, `UNADMITTED`, and `executed: false`.
- PostgreSQL schema `0002` adds tenant-scoped cache keys, row-level policies, distinct service roles, tenant quotas, cost budgets, and hash-linked audit records.
- Object keys are tenant-prefixed. Results use authenticated AES-256-GCM envelopes, digest verification, object versioning, and governance retention.
- Workers run as non-root in read-only containers with dropped capabilities, bounded timeouts/output, runtime-specific leases, retries, and dead letters. Workers cannot admit results.
- Backups are encrypted and integrity checked. The restore path targets an isolated database and cannot overwrite the live service.

## Open findings

| Severity | Finding | Exposure | Required disposition |
|---|---|---|---|
| High | `xlsx@0.18.5` has published prototype-pollution and ReDoS advisories (`GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`). npm reports no registry fix. | Workbook ingestion processes potentially hostile files. | Replace or isolate the parser, apply strict size/time limits, and retest before genuine workbooks enter the pilot. |
| High | Next.js includes a vulnerable transitive PostCSS version with source-map file-disclosure advisories. npm reports no fix for the installed Next release. | The affected processing path is primarily build-time, but an approved clean dependency result is required for release. | Upgrade when the framework ships a fixed dependency or document an accepted, source-backed non-reachability decision. |
| High | The runtime images could not be built or scanned because the Docker builder could not resolve npm, PyPI, or crates.io. | Image contents and manifest digests are not evidenced. | Build in an approved connected builder, generate the image lock, scan all images, and sign/push immutable manifests. |
| High | No real IdP, managed KMS/secret manager, hosted encrypted database, or external alert receiver is configured. | Local secrets and service boundaries are engineering fixtures. | Configure the selected providers and execute tenant-isolation, key-rotation, and alert-delivery tests. |
| High | The encrypted backup round trip passed, but a full PostgreSQL plus object-store restore exercise has not run against built service images. | RPO/RTO and object recovery remain unmeasured. | Complete the isolated restore exercise and retain its receipt before the shadow pilot begins. |
| Blocker | Commercial source rights, named approvers, and approved thresholds are absent. | Real source ingestion and operational decisions have no authority. | Obtain documented rights and signed approval records; keep all current runs synthetic and held meanwhile. |

## Validation evidence

- `npm audit --omit=dev`: 3 vulnerable packages reported (2 high, 1 moderate); no critical findings.
- Production Next.js standalone build: passed without external font access.
- OIDC, tenant boundary, encrypted object, immutability, held-decision, and container-metadata tests: passed.
- PostgreSQL 16 integration: leases, lineage, tenant cache key, cost retry accounting, audit chain, and outbox passed.
- Backup encryption/decryption and digest verification: passed.
- Docker Compose render and shell syntax checks: passed.

This review does not grant production or commercial authority. Re-run it against the final image digests and hosted configuration.
