# Notations State Ledger script review

> Historical checkpoint: image/schema/browser and integration statements below apply to this document’s recorded source. Current durable state/product/read implementations and current image/recovery requirements are summarized in the [platform map](../../../../docs/CURRENT-STATE.md) and [implementation register](../../../../docs/DOCUMENTATION-IMPLEMENTATION-2026-10-29.md). Earlier counts and source/service observations are not current qualification.

**Reference:** `orphicsystems/Notations-State-Ledger` branch `claude/payload-os-frontend-cm3d22`  
**Reviewed commit:** `4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec`  
**Scope:** every one of the 44 files under `scripts/`  
**Review date:** 26 October 2026

The reference repository is guidance, not authority for this ledger. No reference script, fixture, admission, source right, or release decision is copied into the platform. Adaptations retain this repository's existing `UNADMITTED`, held-decision, tenant, and append-only boundaries.

## Complete script inventory and findings

| Area | Files reviewed | Reusable controls |
|---|---|---|
| Thin CLI and review entry points | `admit.entry.ts`, `benchmark.entry.ts`, `boutique.entry.ts`, `candidate-build-review.entry.ts`, `caravan-po-exceptions.entry.ts`, `clearance.entry.ts`, `contract-review.entry.ts`, `evidence.entry.ts`, `industrial-review.entry.ts`, `maintenance.entry.ts`, `replay.entry.ts`, `research-ledger.entry.ts`, `samsara.entry.ts`, `source.entry.ts`, `spatial-demo.ts`, `spatial.entry.ts`, `workbench-candidate.entry.ts` | Refusal is distinct from process failure; watch loops handle signals; input/output is bounded; successful retention is never claimed after an ambiguous storage failure; fixture and local modes are explicit. |
| Deterministic stamping and mutation checks | `stamp-digests.entry.ts`, `stamp-governance.entry.ts`, `stamp-production.entry.ts`, `mutate-ledger.mjs`, `seed-db.ts` | Canonical digest recomputation, immutable output creation, committed demonstrations reproduced by tests, and explicit separation of demonstration rows from admitted state. |
| Benchmarks and deployment traces | `bench-query.ts`, `benchmark-state-kernel.mjs`, `check-state-kernel-traces.mjs` | Synthetic measurements cannot become corpus data; measured source/runtime bytes are hashed before and after; scratch is uniquely owned; failed artifacts are preserved; deployment checks reject local history, tests, compiler scratch, and missing runtime-read files. |
| Native replay and pinned-source verification | `check_calibrated_workbench.py`, `check_instrument_replay.py`, `instrument-replay-verify.py`, `test_instrument_replay_verify.py`, `instrument-result.entry.ts` | Full commit pins, clean-checkout checks plus direct Git blob-byte verification, ignored/symlink/submodule refusal, isolated bytecode, fixed import allowlists, strict JSON, bounded data, no artifact-selected code paths, and rechecking source after execution. |
| GAT bootstrap and audit | `gat-audit-runner.py`, `gat-bootstrap.mjs`, `gat-source.mjs` | Download size and SHA-256 verification, exclusive file creation, sanitized Python/pip environment, installed-code comparison to the pinned wheel, and explicit audit blockers rather than inferred readiness. |
| Local services and end-to-end isolation | `coordination-dev.mjs`, `production-dev.mjs`, `state-kernel-dev.mjs`, `production-worker.entry.ts`, `production-e2e.mjs`, `state-kernel-e2e.mjs` | Loopback-only opt-in services, bounded worker messages, signal propagation, unique test histories, cleanup only after success, and preservation of failed test state for inspection. |
| Industrial qualification and delivery | `industrial-operations.entry.ts`, `qualify-industrial-operations.entry.ts`, `qualify-industrial-viewer-fixture.entry.ts`, `test-industrial-distribution-browser.mjs` | Separate liveness/readiness, graceful drain, authenticated digest-bound delivery, `no-store`, audit chains without secrets, dependency reinspection on every retained read, revocation, corruption refusal, and source/journal non-mutation proofs. |
| Earth asset entry point | `earth-assets.mjs` | Runtime assets must be explicitly selected and pinned; configuration or candidate payloads cannot appoint executable code. |

## Adaptations applied here

1. Final worker images now copy an explicit runtime allowlist instead of the whole repository.
2. `pilot:verify-images` performs both directions of the reference trace check: forbidden development paths must be absent, and every runtime-executed/read file must be present.
3. Image verification records the reference commit, exact image IDs, runtime users, required paths, top-level filesystem inventory, and inventory digest.
4. Julia loads immutable precompiled code from `/opt/julia-depot` before writable scratch, so read-only execution does not require an executable tmpfs.
5. The Julia runtime allowlist and immutable depot are assembled in one payload layer and copied once into the final image. The final image selects the numeric non-root identity without another filesystem mutation, preventing VFS builders from duplicating the Julia base and depot.
6. Pilot liveness is dependency-free and non-authoritative; readiness checks PostgreSQL and object storage and returns `draining` after termination begins. The app and workers receive bounded drain windows suited to their workloads.
7. The workload benchmark records source digests, commit and dirty state, machine/runtime details, percentile distribution, memory change, and verifies that measured sources did not change.
8. Registry failover remains opt-in and lockfile-integrity checked; image builds use bounded retries for transient registry failures and accept explicit immutable base-image IDs or approved registry digests.
9. Native worker stdout must decode as valid UTF-8 and parse as one strict JSON value; duplicate object members, trailing data, malformed values, and non-finite numeric results are refused.

## Boundaries still requiring separate closure

- Browser-level authenticated pilot testing does not yet match the reference repository's revocation, dependency-corruption, drain, and mobile scenarios.
- Third-party source checkouts used in future transformation contracts will need full commit pins, direct blob-byte verification, symlink/submodule rules, and import allowlists. Current pilot kernels are built into immutable images from this repository instead.
- Registry promotion, signatures, hosted identity/KMS/PostgreSQL, live Cloudflare R2 recovery, alert delivery, commercial source rights, named operators, and approved thresholds remain external release gates.

None of these observations grants production authority. Production remains `NO-GO` until the separate commercial, security, recovery, and operations approvals are retained.
