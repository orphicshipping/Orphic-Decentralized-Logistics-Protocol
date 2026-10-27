# Sequential local completion

Local completion precedes deployment work. Work on one implementation objective, resolve its failing checks, retain the evidence and then advance the queue. External credentials and commercial approvals are deferred. A local pass does not grant production or operational authority.

The macro architecture remains retained observations → versioned transformations → governed jobs and results → evidence/state projections → the shared twin/workbench → exact-action review → outcomes and corrections. The ledger, intake and execution services retain their existing authority boundaries.

## Recovery and release safeguards — verified locally

- The release preflight checks all six immutable images and thirteen service bindings against a clean current-source image lock. Missing images, stale locks, duplicate services and unrecognized overlay directives block launch. Root `stack:up`, `stack:install` and `stack:postgres` run this check first. The current historical image set correctly reports `BLOCKED`; it has not been rebuilt or qualified.
- Backup encryption and decryption publish files exclusively. Decrypted plaintext is published only after GCM authentication and plaintext digest verification. Existing outputs, ambiguous/oversized manifests, symlinked manifests, wrong keys and tampering are refused; temporary plaintext is removed.
- `pilot:rehearse-recovery` creates fresh source/target databases and object buckets on loopback services. It performs an actual dump, encrypted archive, restore, object import and journal verification. It restores schema `0005`, all 87 contracts, a succeeded isolated Node job, its encrypted input/request/result, artifact lineage, read custody and published outbox/journal. Repeated object import produces duplicates without overwriting objects. All observations/results remain unadmitted.
- The [recovery receipt](evidence/local-recovery-2026-10-27.json) includes the baseline commit, dirty-tree disclosure and implementation-file hashes. It is evidence for this local rehearsal, not a clean-source release certificate. Synthetic image bindings exercise SQL fencing; they are explicitly not physical image identities.

Verification on 2026-10-27: backend TypeScript and changed-file ESLint passed; the 902-test backend run passed 897 tests and skipped five with zero failures. Four database/object integration tests then passed sequentially with their local service settings enabled, leaving only the Julia runtime bridge unexecuted. Those tests exercise actual API database roles, OIDC test identities, acquisition capture, worker execution, object retention, outbox publication, replay and governed reads. Handoff inspection passed. Native Rust 1.99.1 compiled and passed both numerical tests; its generated toolchain lives in ignored `.tools/`.

### Repeat the isolated recovery rehearsal

Use disposable local PostgreSQL 16 and an S3-compatible object server. PostgreSQL client tools (`pg_dump`, `pg_restore`) and `tar` must be on PATH. Supply only local test credentials through the environment. The command refuses non-loopback service URLs and never selects the application's database or bucket. It generates both databases and buckets itself and removes those resources after verification.

```bash
cd platform/industrial-data-platform
PILOT_LOCAL_REHEARSAL=true \
PILOT_REHEARSAL_PG_URL="$LOCAL_TEST_POSTGRES_URL" \
PILOT_REHEARSAL_S3_ENDPOINT="$LOCAL_TEST_S3_ENDPOINT" \
PILOT_REHEARSAL_S3_ACCESS_KEY="$LOCAL_TEST_S3_ACCESS_KEY" \
PILOT_REHEARSAL_S3_SECRET_KEY="$LOCAL_TEST_S3_SECRET_KEY" \
npm run pilot:rehearse-recovery -- /tmp/orphic-local-recovery.json
```

The PG identity needs database creation and schema installation privileges on the disposable cluster. The object identity needs bucket creation/deletion for the generated fixture buckets. Local R2 wire-profile emulation does not verify Cloudflare bucket locks, IAM, geographical recovery, continuous backup, PITR or operational RPO/RTO acceptance.

## Durable temporal claim history — verified locally

[Schema `0006` and the authenticated state API](DURABLE-TEMPORAL-STATE.md) persist tenant claims, corrections and retractions without overwriting history. Recording times come from PostgreSQL; prior known-at views survive later corrections and database restore. Purpose-bound reads persist exact scoped receipts and audits. All claims remain unadmitted.

The host production build and a real HTTP/OIDC test through the compiled app passed. Durable tests cover reopen, concurrent idempotency, clock regression, direct-mutation denial, actual RLS and explicit overflow refusal. The updated recovery receipt verifies 18 tables and the original/corrected temporal history. Full backend regression: 906 tests, 905 passed, zero failures, one Julia runtime skip. Full ESLint passed. The earlier 0005 receipt has been superseded for current-source qualification.

The [verification record](evidence/local-temporal-verification-2026-10-27.json) binds the changed implementation files and current recovery receipt. The frontend seam, provenance checks and all 345 frontend tests passed. A separate cleanup regression verifies that a real in-flight query survives fixture cleanup until its connection closes.

T12 is complete for this bounded local claim-history contract; canonical admission remains T11. The current task overlay is **11 completed locally, 14 partial, 5 latent and 7 requiring initiation**. The original audit preserves its baseline; its JSON includes this follow-up overlay.

## Next local queue

Advance this list sequentially. Keep completed primitives distinct from a working durable integration; retain failures and explicit limitations instead of converting them into green status.

1. Durable package, recipient, delivery, correction and acknowledgement integration through existing governance (T13/T14).
2. Fenced acquisition scheduling/checkpoints and bounded retry/backpressure (T15).
3. Semantic workflow handoffs and retained per-step successes/failures (T17).
4. Continuous local telemetry intake, query/retention and alert-delivery rehearsal (T18).
5. Remaining native runtime, coherent physical image set and supervised browser-to-worker/storage qualification; local fault, load and recovery exercises (T01/T07/T09/T10).
6. Reconcile the full [audit task register](SYSTEM-AUDIT-TASKS-2026-10-27.md) against fresh evidence. No overall 100% completion or zero-failure guarantee is asserted by this checkpoint.

Hosted identity, live Cloudflare storage, real source rights, named acceptance and hardware field qualification remain outside this local sequence. Do not request them as prerequisites for the work above.
