# Durable temporal claims

> Inventory note, 29 October: counts and execution receipts below retain their original feature checkpoint. Use the [generated current inventory](CURRENT-CAPABILITY-INVENTORY.json); later code does not retroactively requalify earlier receipts.

Schema `0006` adds append-only, tenant-scoped claim history to the existing PostgreSQL coordination service. The API reconstructs a view at a valid time using only claims recorded by the requested known time. Corrections retain their predecessors. Competing claims remain visible as conflicts.

The records are unadmitted assertions. `ASSERTED` describes a claim's status; it does not admit a fact, publish it, or authorize an operational action. `publishedAt` is always null on this API.

```mermaid
flowchart LR
  O[Retained tenant observations] --> V[Verify exact source IDs and digests]
  V --> W[Authenticated claim append]
  W --> P[(PostgreSQL claim history)]
  W --> A[Atomic append audit]
  P --> R[Valid-at / known-at reconstruction]
  R --> C[Conflicts and correction history]
  R --> H[Purpose-bound read receipt and audit]
  H --> J[Authenticated JSON state view]
```

All nodes above are implemented and locally verified. The diagram describes the claim API, not accepted-state admission or a new control interface for physical operations.

## Write

`POST /api/pilot/state` requires a verified OIDC identity with `pilot:state-write` and a matching `x-tenant-id` header. The request contains exactly these eight fields:

```json
{
  "id": "eta-claim-1",
  "entityId": "shipment-1",
  "predicate": "eta",
  "value": null,
  "valid": { "from": "2026-10-27T00:00:00.000Z", "to": null },
  "sourceEvidence": [
    { "observationId": "YOUR_RETAINED_OBSERVATION_ID", "observationDigest": "sha256:YOUR_RETAINED_OBSERVATION_DIGEST" }
  ],
  "corrects": null,
  "status": "ASSERTED"
}
```

Use the actual ID/digest returned by the existing observation-retention API. Unknown values can remain null, and partial objects retain absent fields. Each referenced source is checked in the authenticated tenant's encrypted object store before a claim row is appended. Missing, tampered or foreign-tenant sources prevent the append.

The database assigns `recordedAt`. Caller-supplied tenant, recording/publication time, digest or authority fields are refused. Repeating a claim ID with identical normalized content returns the original claim and timestamp; changing its content returns 409. Appends and their audit events commit together. Runtime roles cannot insert, update or delete history directly.

A correction supplies a new ID and `corrects` pointing to an existing claim for the same tenant, entity and predicate. A retraction has status `RETRACTED` and also requires a correction target. Independent, conflicting assertions do not overwrite one another.

## Read

`GET /api/pilot/state?entityId=shipment-1&validAt=...&knownAt=...` requires `pilot:state-read`, a matching tenant header, and `x-read-purpose: temporal-state-inspection`. Only those three query parameters are accepted, once each.

- Validity intervals are half-open: `[from, to)`; null `to` is open-ended.
- Recording times use the PostgreSQL clock at millisecond precision. Per-entity timestamps advance strictly; the writer waits briefly for real clock progress and returns 503 without appending if the clock does not advance. It does not manufacture a future recording time.
- A later correction changes a later known-at view while preserving earlier views. Reads return surviving assertions and explicit conflicts. They execute no models or physical actions.
- The response includes tenant/entity scope, state, exact source ID/digest references for each visible claim, `UNADMITTED` standing and `authoritative:false`. Its complete scoped digest is returned as `x-result-digest`, with a persisted read-receipt hash. The API audit must match that receipt's subject, resource and result digest.
- Foreign-tenant or nonexistent entity history returns the same 404. Wrong role, purpose and tenant-header boundaries are refused.

This bounded contract accepts at most 100 source references, 32 KiB of temporal JSON and 24 levels of nesting. Each entity permits 1,000 claims. Overflow returns 413; reconstruction never silently truncates history. Larger histories need a separately qualified pagination/reconstruction contract.

## Install, run and verify locally

Rerun the existing pilot installer to apply schema `0006`; merely updating source does not migrate a running database. The installer preserves the older `0005` migration fence and the existing worker, review and metrics capabilities. Older backup checkpoints do not qualify schema `0006`; take a fresh backup after migration. Recovery verification now requires at least 18 coordination tables.

```bash
cd platform/industrial-data-platform
npm run build:local
npm run start:local
```

The host build uses installed dependencies and binds the app to loopback. The default `build` retains standalone container packaging. The host build is not qualification of the six-image release set.

For disposable PostgreSQL and object services, the temporal tests create their own databases and buckets:

```bash
CLOSURE_TEMPORAL_PG_URL="$LOCAL_TEST_POSTGRES_URL" \
CLOSURE_E2E_S3_ENDPOINT="$LOCAL_TEST_S3_ENDPOINT" \
CLOSURE_TEMPORAL_HTTP=true \
node --import tsx --test --test-concurrency=1 \
  tests/temporal-durable.test.ts tests/temporal-api-e2e.test.ts
```

The test fixture expects the existing `pilot_api` runtime database role. Optional `CLOSURE_RUNTIME_ROLE_PASSWORD`, `CLOSURE_E2E_S3_ACCESS_KEY` and `CLOSURE_E2E_S3_SECRET_KEY` settings select disposable local fixture credentials. These tests refuse non-loopback endpoints. HTTP mode starts the compiled app on a loopback port and stops it after verification; fixture databases are dropped only after their connections close.

Verification covers real HTTP/OIDC and runtime-role access, retained-source checks, absent/partial values, reopen persistence, exact idempotency, concurrent duplicates, correction cycles, retractions, clock regression, row isolation, denied direct mutation, forged read-custody links and overflow refusal. The [current recovery receipt](evidence/local-recovery-2026-10-27.json) also verifies restored temporal history and earlier knowledge after a real encrypted PostgreSQL/object/journal restore.
