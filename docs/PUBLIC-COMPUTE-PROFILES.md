# Public compute request profiles

All **118 capability definitions / 119 current implementation identities** have public submission, status and retained-result read support. The catalog exposes a versioned `requestProfile` so the shared instrument workbench can prepare each existing payload format. This adds no plugin loader or arbitrary command execution.

| Profile | Methods | Payload / custody |
| --- | ---: | --- |
| `OPERATIONAL` | 107 | Existing operation contract, authenticated tenant and exact input observation IDs; separately retained exact request required. |
| `CATALOG_INPUT` | 6 | Fixed wrapper below; complete source union and separately retained exact request required. |
| `COVARIANCE` | 2 | Existing covariance request and its input source IDs. |
| `AFFINE` | 1 | Existing covariance/constraint request and complete source union. |
| `GRAPH` | 2 | Existing graph/query or graph/kernel-binding payload and complete source union. |
| `SETTLEMENT` | 1 | Existing tenant decision envelope and settlement source custody. |

The existing public request formats remain compatible. All 118 capabilities accept the modern explicit semantic job format. The 98 legacy adapters pin reviewed convention metadata and retained input values; existing bounded public formats remain compatible. Existing native/CLI kernel inputs remain compatible. The five older public formats do not receive an unsupported separate `requestEvidence` field from the workbench.

## Six fixed kernel adapters

| Method | Exact version | Source binding |
| --- | --- | --- |
| `adapter.stac.pydantic` | `1.0.0` | Exactly one retained `pilot.stac-document-claim.v1` with identical feature, source URL and declared source digest. |
| `spatial.rtree` | `spatial.rtree.v1` | Union of every item's source IDs. |
| `projection.corridor-delay.julia` | `projection.corridor-delay.julia.v1` | Exact declared source set, represented in the supplied corridor observations. |
| `cost.volume-breakpoint` | `cost.volume-breakpoint.v1` | Union of every tier's source observation ID; coverage must be `complete` or `partial`. |
| `registration.rigid-correlated` | `registration.rigid-correlated.v1` | Fit controls, held-out controls and noise source. |
| `replay.recorded-multimodal` | `replay.recorded-multimodal.v1` | Clocks, calibrations, poses, observations and association sources. |

The public payload is `pilot.catalog-input.v1`. The authenticated tenant is checked on the wrapper; only the unchanged `input` reaches the fixed kernel. The supervisor applies the same projection before validating output. Python retains its closed native request schema.

For example, this is the payload for a synthetic zero-volume cost calculation:

```json
{
  "contract": "pilot.catalog-input.v1",
  "tenantId": "tenant-a",
  "inputObservationIds": ["obs-tier-example"],
  "input": {
    "id": "cost/example-zero",
    "volume": 0,
    "volumeUnit": "t",
    "currency": "USD",
    "tiers": [{"upTo": null, "rate": 2, "sourceObservationId": "obs-tier-example", "coverage": "partial"}],
    "assumptions": ["Synthetic marginal-rate example with no fixed charge."],
    "applicability": "Local method qualification only."
  }
}
```

In the shared workbench:

1. Retain the actual source observations and select their returned receipts.
2. Select the catalog method and prepare its declared profile. For the six adapters, enter the fixed wrapper and original native input.
3. Review the exact request. Confirmation retains it as a distinct `pilot.operational-request.v1` observation, then submits the payload with the actual source/request receipts.
4. Inspect the job and retained result; a fresh export rechecks current permissions.

The zero calculation produces zero without inventing tier consumption; its governed job still retains the complete declared input/request lineage. Output IDs may contain Unicode, slashes or internal spaces and remain literal display data. Job and source selectors keep their stricter platform grammar; output IDs never become API paths or commands.

Retention proves what was supplied and computed. A retained STAC document claim does not verify provider authenticity or data-use rights, and computation does not admit evidence or authorize a booking, vehicle or equipment action. Results remain `UNADMITTED`.

Qualification records are indexed in [local completion](LOCAL-COMPLETION.md). Direct-route, compiled HTTP, browser, immutable-image and operating qualification remain distinct evidence layers.
