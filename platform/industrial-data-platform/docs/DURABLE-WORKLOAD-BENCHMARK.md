# Durable local workload measurement

`npm run pilot:benchmark:durable -- --output /absolute/outside-checkout/fresh.json`
measures the existing signed, compiled HTTP API, PostgreSQL queue and attempt
history, encrypted S3 objects, four runtime supervisors and isolated kernel
processes, outbox publisher, and verified journal. It creates and removes its own
database, bucket and private process directory. It does not use an in-memory
queue as evidence of service throughput.

The six equally weighted families are STAC metadata validation (Python), bounded
R-tree selection (Rust), partial corridor field projection (Julia), shipment
exception assessment, exact material genealogy and calibrated uncertainty
windows (Node). Inputs are small repeated reference fixtures. They do not
represent large imagery, LiDAR, actual customer distributions or GPU workloads.
Every input is retained through the public observation API, and every successful
result is read back through the authorized result API. Independent fixture
assertions accompany execution and publication checks. Results stay UNADMITTED.

## Prerequisites and execution

Use the pinned backend Node 22.23.4, Python environment, native Rust spatial
binary, Julia environment/depot, and an existing local PostgreSQL/S3 fixture.
The benchmark refuses tracked changes and runs the same pinned Next/Turbopack
host build as `npm run build:local` before creating the fixture. That build has
a separate 180-second ceiling and a credential-minimal environment. Its source,
command, runtime, exit outcome and output digests are retained separately from
service timings. Tracked implementation/fixture sources and host supervisor
helpers are hashed before/after. Compiled server, static assets and root runtime
metadata are inventoried before/after with file/byte ceilings and no symlink
following. Mutable cache, tracing, diagnostics and compiler tooling are explicitly
excluded. A BUILD_ID by itself is never treated as source or artifact custody.

Provide `CLOSURE_PRODUCT_PG_URL` (or `CLOSURE_PG_URL`),
`CLOSURE_E2E_S3_ENDPOINT`, `CLOSURE_E2E_S3_ACCESS_KEY`,
`CLOSURE_E2E_S3_SECRET_KEY`, and `CLOSURE_RUNTIME_ROLE_PASSWORD` through the local
fixture's secret environment. PostgreSQL and S3 must be loopback services.
Set `PILOT_RUST_BIN`, `PILOT_JULIA_BIN`, `PILOT_PYTHON_BIN` if not using defaults,
and activate the installed Julia depot. Do not paste or commit credentials.

```bash
export ORPHIC_DURABLE_BENCHMARK=true
npm run pilot:benchmark:durable -- \
  --output /tmp/orphic-workload/receipt-unique.json \
  --phase-jobs 12 --soak-seconds 30 --soak-jobs 48 \
  --wall-seconds 600 --storage-mib 512 \
  --parent-memory-mib 512 --descendant-memory-mib 4096
```

The file must be fresh, absolute and outside the checkout (including resolved
parent symlinks). It is created exclusively with mode0600. Run the benchmark
serially with other local service qualifications. It never starts, stops or
deletes shared PostgreSQL/S3 services. The existing fixture deletes only its
generated database/bucket; `verifyProductFixtureRemoved` independently checks
their absence. Owned process groups must quiesce before private directory cleanup.
Failed runs keep a failed receipt and cannot become a clean pass by retrying.

## Boundaries and reported evidence

- Tenant concurrency phases 1, 2, 4 use one supervisor/kernel per runtime and the
  existing atomic SQL quota. The default is 12 jobs per phase, followed by complete
  six-family batches for 30 seconds, capped at 48 jobs. Reaching the soak job cap
  early is recorded, not labeled as a completed duration. Already admitted jobs
  drain within the wall ceiling. One recovered negative-control job is excluded
  from measured phase quantiles.
- The control proves HTTP 429 at a full queue, idempotent HTTP 200 with the same
  job, and no lease/attempt/reservation under insufficient budget. Restoring the
  declared fixture budget allows that same job to finish. No timestamps are
  rewritten to manufacture timeouts or performance.
- Receipts include source/runtime versions, source and binary digests, exact
  spec/resources, admitted job/attempt/output identities, first-attempt outcomes,
  retries, deadline failures, errors, and declared partial/complete/unknown
  scientific coverage. Successful execution does not establish completeness.
- Nearest-rank p50/p95/p99 cover HTTP submission, SQL queue delay, full supervised
  execution, authorized result read, outbox publication and creation-to-publication
  time. Result polling adds 100ms idle intervals plus query overhead. Small samples provide descriptive evidence,
  not an accepted production SLO. Per-family and per-phase samples remain visible.
- Memory sampling covers this harness and its descendants with 250ms idle intervals;
  actual inter-sample gaps and measurement overhead are reported. It excludes
  shared PostgreSQL/S3 service memory, can double-count shared pages and miss short
  peaks, and is not cgroup enforcement. Contract process guards remain in effect.
  Parent CPU is measured; whole-host compute/energy and GPU costs are unknown.
- Actual private-database size, encrypted-object size/count and journal bytes are
  sampled every fourth resource sample and retained before/after. The ceiling excludes shared WAL
  and storage-provider amplification. Samples are bounds observed at those times,
  not a provider-wide storage cap.
- Cost records are **internal contract reservations**. Unknown settled/provider
  invoices stay null. They are never reported as measured commercial cost.

Host IPC uses explicit protocol stand-in image IDs. It establishes process and
guardian execution for this workload, not immutable image/network-namespace
qualification. Local fixture retention is synthetic; it does not qualify provider
bucket locks. Production load, multi-host behavior, failover, sustained operating
envelopes, commercial acceptance limits and real invoices require their own
evidence. This command makes no changes to release approval or physical authority.

The older `pilot:benchmark` remains an in-memory queue microbenchmark. Its result
cannot substitute for this durable service measurement.
