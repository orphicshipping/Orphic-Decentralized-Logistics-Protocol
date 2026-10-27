# Explicit retained computation replay

This integration adds a new governed invocation over an existing retained local computation. Reading an old result remains a read. It does not run an instrument, update the original job, or replace the original artifact.

## Executable path

`POST /api/pilot/replay` accepts exactly:

```json
{"jobId":"the-original-job-id","idempotencyKey":"a-new-replay-key"}
```

The route requires the same verified OIDC tenant plus all three roles: `pilot:compute`, `pilot:compute-read`, and `pilot:observation-retain`. It:

1. Loads the tenant's succeeded original PostgreSQL job and verifies its retained encrypted result against the durable output digest.
2. Loads the original submission custody manifest and checks its payload, source lineage, input digest, and parameter digest against that job. It resolves and verifies the original retained source objects and exact request snapshot.
3. Records the original-result read using the existing `compute-result-inspection` receipt and `compute.read` audit capability. The audit retains `intent: explicit-replay` and the new invocation identity.
4. Derives a small comparison summary from the verified full result. The full original stays in its existing encrypted compute object. A new unadmitted source claim retains its job/result identity and comparison commitments, rather than duplicating a potentially large result inside a 60 KiB observation envelope.
5. Retains the exact new replay request through the existing observation API. Replay source lineage includes the original measurement sources, original request observation, and original-result summary observation.
6. Calls the existing compute POST path. Its admission, quotas, budget, immutable worker binding, queue, supervised execution, result retention, outbox and read controls continue to own execution.

The registered operation is `instrumentation.replay-check@instrumentation.replay-check.v1`, implemented in `src/pilot/instrument-replay.ts`. It re-executes a currently supported local operation with the exact original payload. Fixed calibrated/identified workflows and bounded investigations can be replayed. Recursive replay is refused; the shared dispatcher also limits indirect composition recursion.

A new idempotency key produces a new invocation, input digest, queue job and retained result occurrence. Retrying the same key reuses that invocation and job. The invocation is included in the retained request so identical scientific inputs cannot make an existing cached occurrence masquerade as a fresh execution.

## Separate comparisons and claims

The receipt reports three content comparisons independently of software binding:

- **Numerical:** finite binary64 numeric leaves at their exact JSON-pointer paths in the declared scientific view. Counts and digests must agree. This profile does not interpret rational strings as binary64 numbers.
- **Scientific result content:** the complete `/result` subtree when present, otherwise the top-level output after removing enumerated custody/software fields. This covers rational strings, missing values, status information and other retained scientific content that the numeric-only comparison excludes.
- **Exact output:** a commitment to the complete operation output, including its metadata.

Contract-version comparison is separate. The original retained compute wrapper records a contract version and image digest, but no source digest. Consequently original-source equality is unavailable and `completeBindingIdentityEstablished` is always false. The current source/library snapshot is explicitly declared metadata. The route supplies no claimed current child-image digest; the new outer retained compute result independently records its actual replay worker image. Equal content does not establish equal software, physical accuracy, semantic compatibility, calibration or independent numerical verification.

The pure numerical operator can check commitments, schemas, tenant, lineage and unchanged-input binding. It cannot establish that a caller-declared historical job exists in PostgreSQL. Its receipt explicitly says so. Actual historical-job and encrypted-object verification belongs to the authenticated replay API, whose read receipt and audit are retained. A direct generic compute invocation of the numerical operator remains an unadmitted declared-reference analysis.

## Submission custody and recovery

The existing compute POST now retains an immutable `pilot.compute-submission-custody.v1` object at:

```text
compute/<job-id>/inputs/<input-digest>.json
```

PostgreSQL already retains the payload, input digest and parameter digest, but not the source/request reference preimages needed to resolve old objects. This small existing-object-store addition preserves those exact bindings without introducing a schema, scheduler or second canonical store.

This manifest is replay custody, not a new kernel-input gate. Its write occurs after the existing queue admission and settlement input activation. A manifest-write failure may leave an otherwise valid queued or completed job; retrying the original request with the same idempotency key recovers the manifest. No transaction across PostgreSQL and object storage is claimed. The replay route can also leave unadmitted retained request/source claims when later compute quota or enqueue checks refuse the invocation.

Historical jobs created without this manifest remain readable. Replay refuses them with `instrument-replay-custody-missing`; it does not guess lost digest bindings. The new profile bounds the complete replay request to 58 KiB and the normal observation structural budget. Large original results are handled by compact commitments; original requests that themselves exceed the remaining envelope are explicitly refused.

## Verification

Focused regression coverage exercises actual local kernels, unchanged original payloads, separate numerical/software comparisons, large calibrated/identified workflow results, exact lineage and tenant rejection, recursive calls, immutable submission bindings, fresh invocation identities and supervisor rejection of a self-rehashed forged comparison.

The dedicated PostgreSQL/S3 test uses its own database (`CLOSURE_REPLAY_PG_URL`) and an actual `pilot_api` login (`CLOSURE_REPLAY_API_PG_URL`). It is enabled only when that database and `CLOSURE_E2E_S3_ENDPOINT` are supplied; an ordinary unit run must not be described as having exercised it. Its synthetic source portfolio proves the integration path, not live hardware, commercial-source rights, external bucket-lock enforcement or physical calibration.

Executed on 2026-10-27 using Node 22.23.4: nine focused tests plus the real PostgreSQL/encrypted-S3/OIDC/`pilot_api` integration test passed, zero failures and zero skips. The integration also injected a submission-manifest storage failure after queue admission, observed the single valid queued job, and proved same-key retry repairs custody without creating a second job. The actual identified workflow's original output exceeded 60 KiB while its compact replay request passed the existing retained-observation envelope. Targeted ESLint and full TypeScript checks passed. No live source, physical instrument, deployment or independent scientific qualification is claimed by this receipt.
