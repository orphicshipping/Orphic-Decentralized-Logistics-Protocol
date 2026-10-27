# Logistics, fleet and sensing integrations

The first donor group was assessed against Orphic's existing evidence, computation and operations model. Six unique accessible projects informed five original, bounded TypeScript kernels described below. The [second group](./SCIENTIFIC-SIMULATION-INTEGRATION.md) and [third group](./GEOSPATIAL-ROUTING-INTEGRATION.md) each add five further kernels under the same protocol. The [fourth group](./IMAGERY-GNSS-SPATIAL-TOOLKIT.md) adds four operations, including actual pinned Turf and Proj4 dependencies. No donor application tree, training data, model weights, credential or live database was imported. The fourth group explicitly installs the narrow registry packages listed in its integration guide. Archive instructions were treated as source material, not operating instructions. See [first-group archive provenance and license evidence](./DONOR-ARCHIVE-PROVENANCE.md).

## Implemented operations

| Compute contract ID | Version | Implemented behavior | Explicit limit |
| --- | --- | --- | --- |
| `logistics.supply-chain-risk` | `logistics.supply-chain-risk.v1` | Interval stock coverage, lead-time/disruption buffer, supplier threshold assessment, missing/stale/conflicting evidence and operator recommendations | Deterministic policy classification; no stockout probability, fabricated market feed, automatic procurement or quantity recommendation |
| `fleet.dispatch-feasibility` | `fleet.dispatch-feasibility.v1` | Tenant-bound capacity/capability/freshness screening, interval stop schedules, waiting/service duty, robust candidate ranking; retained Fleetbase order/waypoint and vehicle export adapters | Single-order candidate screening; no global routing optimization, reservation, legal hours-of-service certification or dispatch execution |
| `booking.intent-check` | `booking.intent-check.v1` | Native secp256k1 signature verification of an exact provider intent, commercial scope/key/payment-term comparison, integer budget, expiry and nonce snapshot checks | Dry run only; a signature is not provider admission or settlement; current nonce/revocation/payment checks still belong to existing execution authority |
| `decision.explain-additive` | `decision.explain-additive.v1` | Declared additive-model baseline, feature contributions, range sensitivity, direct-prediction checks and reconstruction discrepancy | No SHAP, causal claim, black-box explanation, or model accuracy certification; absent features remain unknown |
| `sensing.camera-ground` | `sensing.camera-ground.v1` | Calibrated camera rays intersect a declared metric ground plane; pixel covariance propagates with correlation; occluded/missing/horizon/out-of-range inputs remain unavailable | Ground hypotheses under a plane model; no neural BEV training, occupancy/free-space guarantee, super-resolution, obstacle localization certification or vehicle control |

The current catalog contains 68 transformations, including 65 Node transformations and fifty-seven operational kernels. All fifty-seven use the existing authenticated compute API, tenant quota/budget checks, durable queue, runtime image binding, secret-free isolated executor, supervisor validation, immutable encrypted results, artifact lineage, outbox, governed result read and audit receipts. They do not create another database, scheduler, approval service or execution authority. The existing twin/workbench can consume these retained artifacts through the governed API; these integrations do not add a separate dispatch UI or live Fleetbase service.

## Evidence custody and standing

Every request declares the exact union of its nested source observation references. The API verifies each corresponding immutable retained observation by tenant, identity and digest. All fifty-seven operational contracts require `requestEvidence`: a distinct retained observation with this exact shape:

```json
{
  "id": "request-risk-001",
  "contract": "pilot.operational-request.v1",
  "tenantId": "pilot-huron-south",
  "request": { "contract": "<operation request schema>", "tenantId": "pilot-huron-south" }
}
```

`request` must contain the complete validated payload, not the abbreviated object above. `createOperationsRequestObservation()` constructs the snapshot. Retain it using the existing `POST /api/pilot/observations` with `pilot:observation-retain`, then pass its returned `observationId` and `observationDigest` as `requestEvidence` to `POST /api/pilot/compute` with `pilot:compute`. Supply the actual nested sources separately as `sourceEvidence`. The request snapshot must use an identity distinct from those sources.

Submission shape:

```json
{
  "contractId": "logistics.supply-chain-risk",
  "contractVersion": "logistics.supply-chain-risk.v1",
  "idempotencyKey": "risk-001",
  "payload": { "contract": "<complete validated request>" },
  "sourceEvidence": [{ "observationId": "source-001", "observationDigest": "sha256:<64 hex characters>" }],
  "requestEvidence": { "observationId": "request-risk-001", "observationDigest": "sha256:<64 hex characters>" }
}
```

The API binds the exact request snapshot reference into the job input and parameter digests and compares its retained contents before enqueueing. Changing a scalar, calibration, coefficient, declared term, clock, policy or source reference requires a matching new retained request claim. This proves custody of what was submitted. It does not establish that an unrelated source document supports a claimed scalar or that a calibration describes physical hardware. Receipts therefore explicitly carry `sourceLinkage: "DECLARED_REFERENCES"`, `measurementSupportEstablished: false`, `standing: "UNADMITTED"` and `authoritative: false`. A future extraction/admission contract must establish measurement support independently.

The supervisor recomputes each bounded deterministic operation against the leased tenant/payload and compares the full receipt before retaining any output. A self-consistent forged digest or rewritten artifact ID cannot bypass this check. Local pure functions and synthetic replay fixtures remain useful for research; they do not themselves perform authenticated retention or admission.

Read status through `GET /api/pilot/compute?jobId=<id>` with `pilot:compute-read` and `x-read-purpose: compute-status`. Read the retained receipt with `include=result` and `x-read-purpose: compute-result-inspection`. Existing tenant verification and read-receipt rules apply.

## Verification and remaining boundaries

`operationsRehearsalCases()` provides deterministic synthetic inputs for all fifty-seven operational contracts. The standard Node image rehearsal includes each operation. Unit regressions exercise missingness, thresholds, intervals, exact timestamps, partial coverage, provider terms, signatures, sparse camera geometry, covariance and numerical conditioning. Integration tests exercise retained claims, queue deduplication, the real isolated Node child, supervisor validation, result digests, artifact metadata, outbox and tenant/forgery refusal. The conditional real PostgreSQL/S3-compatible API test also covers all fifty-seven operations when its `CLOSURE_E2E_*` variables are configured.

Production use still requires the existing clean image build/scan/sign/rehearsal and hosted identity/storage/recovery gates. The Fleetbase adapter requires a qualified, explicitly licensed live deployment and API contract tests before network connection. Camera projection requires actual calibration, undistorted pixels, evidenced frames/timing and hardware validation. No public or private operational source was connected by this integration.

Both autonomous-fleet uploads and the LiDAR super-resolution archive exceeded the file transfer tool's 32 MiB limit and were unavailable locally. Their contents and licenses remain unreviewed; no implementation or capability is attributed to them. The duplicate Cam2BEV upload was verified byte-identical and reviewed once.
