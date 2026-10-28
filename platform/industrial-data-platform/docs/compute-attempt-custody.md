# Retained compute attempts

Schema 0012 retains execution custody in the existing PostgreSQL queue authority. Every new leased generation appends a `started` event with a fresh attempt UUID. A terminal transition appends a second event with the same UUID. Job state, attempt events, lease cost reservation, result lineage/outbox and worker audit commit or roll back together through the existing queue transactions. Runtime roles cannot append, edit, delete or truncate attempt custody. The installer remains the database trust authority.

Both events bind the tenant/job/generation, hashed lease fence, input and parameter digests, and selected registered contract/version/spec digest/runtime/source/image/resource bounds. They contain neither the lease token nor input payload or diagnostic error detail. Successful events retain the output digest, observation/artifact references and digest-addressed result key. All events remain `UNADMITTED` and `authoritative: false`.

Terminal outcomes describe observed queue/worker behavior:

| Outcome | Retained witness |
| --- | --- |
| `succeeded` | Existing fenced completion and its output references |
| `failed` | Existing fenced failure transition and bounded error code |
| `timeout` | Existing worker reports `worker-timeout` after bounded handler cleanup |
| `lease-expired` | Recovery closes an expired lease using the database clock |
| `cancelled` | Installer/admin cancels a leased job through the existing queue authority |

Success is engineering execution state. It grants no domain admission, independent model validation, physical authority or deployment qualification. A killed worker can leave only its start until recovery observes lease expiry. `partialResult: none-retained` means that no partial-result reference was committed to this attempt; it invents no intermediate output and makes no claim about unreferenced object-store bytes. Cancelling an unleased job creates no attempt.

The migration locks the job table before custody cutover. Existing generations, including an already active legacy lease, are explicitly marked by `attempt_unrecorded_through`; their starts and outcomes are never fabricated. Existing results remain intact. Reinstallation preserves the cutover marker and all events. Once the legacy lease closes, its next real lease receives ordinary custody.

Authenticated compute status reads expose `attemptHistory` through the existing `pilot:compute-read` role and `compute-status` purpose. The job and history share a repeatable-read snapshot. The response includes at most the latest 50 leased generations (100 events), an explicit truncation flag and the legacy unrecorded boundary. PostgreSQL requires both tenant context and visibility of the underlying job. A canonical status receipt covers the entire history response, and existing authorized export/UI/MCP projections reopen that protected source. Result reads retain their existing response and output-digest receipt contract.

Backup checkpoint v4 binds schema 0012 and attempt-event count/watermark. Full dump/restore includes all 35 runtime tables, attempt rows, indexes, ACLs, exact job/tenant policy and enabled custody/edit/truncate triggers. Older backup checkpoints fail the current qualification gate; retain their matching recovery tooling, restore in isolation, then apply the current migration before creating new evidence.

Native regression invocation, using an already configured disposable PostgreSQL fixture:

```sh
ORPHIC_COMPUTE_ATTEMPT_TEST=true \
ORPHIC_COMPUTE_ATTEMPT_PG_BIN=/path/to/native/postgres/bin \
node --import tsx --test --test-concurrency=1 tests/compute-attempt-store.test.ts
```

The test uses `CLOSURE_PG_URL` and `CLOSURE_RUNTIME_ROLE_PASSWORD` without printing them, creates/drops only its generated databases, and exercises actual login roles, lease/failure/retry, one actual lease expiry, genuine handler timeout, cancellation, signed status/export receipts, failed writes and populated native dump/restore. The separate 52-generation bound check uses the existing installer queue test clock to advance retry backoff; it makes no solver-execution or elapsed-time claim. Frozen legacy rows serve only as migration fixtures. No Docker or GPU is used.
