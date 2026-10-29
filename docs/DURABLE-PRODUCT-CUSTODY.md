# Durable package delivery and correction custody

> Inventory note, 29 October: counts and execution receipts below retain their original feature checkpoint. Use the [generated current inventory](CURRENT-CAPABILITY-INVENTORY.json); later code does not retroactively requalify earlier receipts.

Schema `0007` connects retained observations, completed compute results and temporal claims to immutable package versions. `/api/pilot/packages` uses the existing OIDC identity, tenant scope, PostgreSQL authority, object retention, exact-action reviews and purpose-bound read receipts. It introduces no second ledger or executor. Package contents remain **UNADMITTED**; releasing a dossier does not admit its claims or authorize a physical or commercial operation.

## Content and release

A package draft names its version, members, dependencies and exact retained sources. The server resolves each source under the authenticated tenant and derives payload hashes; clients cannot supply replacement payloads or invented member digests. Delivery reloads those exact sources and verifies every hash before returning a bundle. Missing fields, zero values and explicit nulls survive unchanged. Package metadata is limited to 64 KiB, delivery bundles to 4 MiB, and membership/dependency lists to 100 entries.

An operator proposes a recipient grant with a purpose, expiry and retained evidence. The existing exact-action workflow requires all four current review kinds for that precise package digest, recipient, purpose and grant. Proposal creation does not release data. Review authority is separated by service and role; the current policy permits the same principal to propose and review if the identity provider grants both roles. It does not enforce distinct-person maker/checker approval. The latest review disposition is selected before expiry/revocation checks: an expired approval or revoked refusal never revives an older approval. A fresh disposition is required.

Every delivery rechecks the recipient, purpose, expiry, revocation, correction hold and current reviews. PostgreSQL serializes release against grant/review revocation and corrections. The immutable delivery receipt binds the package and bundle; the read receipt records each actual retrieval. Repeating a delivery ID returns its original receipt only for identical content and creates a fresh read receipt after current authorization succeeds. Direct runtime table mutation is denied.

The database stamps a review or revocation after acquiring the shared proposal lock. A queued refusal therefore cannot be recorded behind a newer timestamp and leave an earlier approval effective. A review that expires during this wait is refused with HTTP 409 and creates no review row. A delivery receipt records authorized release; recipient acknowledgement is separate and is not inferred from successful server execution.

## Correction continuity

A proposed correction identifies affected members, retained evidence and an optional exact replacement version. Dependency closure identifies affected outputs through the package's declared `dependsOn` edges; it does not discover undeclared dependencies. Original sources, package versions and delivery receipts remain unchanged. Proposing a correction holds further releases of the old package; it does not silently substitute newly calculated outputs. A replacement version needs its own grant and reviews.

Each prior release receives a separate immutable correction notice. Its named recipient can inspect this notice and acknowledge its exact digest, including after the original data grant is revoked. This narrow continuity policy exposes correction metadata, not the old bundle or replacement content. Revocation continues to deny data retrieval. An acknowledgement of the original delivery never acknowledges a later correction, and one correction's acknowledgement never closes another correction.

Notification closure means all affected recipients acknowledged that exact notice. It does not establish factual acceptance of the correction, successful downstream recomputation, admission of replacement evidence, or operational approval.

## API scope

| Operation | Role | Purpose for reads |
| --- | --- | --- |
| POST `create`, `correct` | `pilot:package-write` | — |
| POST `propose-grant`, `revoke-grant` | `pilot:package-govern` | — |
| POST `acknowledge-delivery`, `acknowledge-correction` | `pilot:package-ack` | — |
| GET `mode=manifest` | `pilot:package-write` | `package-management` |
| GET `mode=delivery` | `pilot:package-read` | Exact grant purpose |
| GET `mode=correction` | `pilot:package-write` | `package-correction-inspection` |
| GET `mode=notice` | `pilot:package-read` | `package-correction-notice` |

Read requests carry `x-read-purpose`; roles do not substitute for a recipient grant. Source reads do not execute models. Invalid, foreign-tenant, mutable, revoked, expired or insufficiently reviewed requests fail closed.

## Local evidence and limits

The product API test uses the compiled application over HTTP, local OIDC keys, separate API/reviewer database identities, encrypted S3-compatible storage and the actual isolated Node worker. It packages a real retained observation, a completed result and a temporal claim; verifies cross-tenant and role denials; and exercises reviewed release, revocation, replacement holding and correction-specific acknowledgement. Persistence tests additionally cover idempotency, reopen, raw read/write denial on all eight product tables and review expiry/revocation. A deterministic database concurrency regression observes the reviewer session waiting on the actual proposal lock, then verifies the final refusal remains current and an expired queued approval creates no row. The regression failed against the previous pre-lock timestamp behavior.

The isolated encrypted recovery rehearsal restores all 26 runtime tables and the current registered transformation catalog, exact package membership and read custody, a revoked grant and distinct open/closed correction cases. See [verification](evidence/local-product-verification-2026-10-27.json) and [recovery](evidence/local-recovery-2026-10-27.json). Synthetic test reviews are disclosed as fixtures, not commercial approval. Hosted identity, live customer distribution, external notifications, production source rights and physical operations have not been qualified by these local checks.
