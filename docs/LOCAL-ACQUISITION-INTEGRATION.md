# Local acquisition and evidence integration

> Subsequent integration: the pure checkpoint method below deliberately owns no scheduler. A separate [durable acquisition controller](../platform/industrial-data-platform/src/pilot/acquisition-controller.ts) now uses the existing database/leases/intake; its installed portfolio is synthetic USGS pages only. Product-specific public collectors remain separate from that implemented controller. See [durable acquisition](LOCAL-DURABLE-ACQUISITION.md).

Nine additional local operations connect the supplied Data Intake mechanisms to
Orphic's existing retention, computation and workbench services. At integration commit `3e1b074`, the catalogue
contained **68 transformations: 65 Node and three other runtimes**, with
**57 operational contracts**. No donor plugin, external numerical service or
automatic source-URL fetch is required by these new operations.

## Source scope

The Data Intake ZIP contains 537 regular files, all matching their Git blob bytes
at `b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9`. Its archive SHA-256 is
`c4dfebc8b742487adbf89a3f31da755c8f8af153f96f1153dddcc9f236a37431`.
The archive omits the SCOUT gitlink/submodule and is not a standalone executable
copy of that upstream application. Its architecture diagrams do not establish
a universal Evidence → Canonical State → ModelState implementation.

The uploaded Control Protocol ZIP exceeds the file-transfer tool's 32 MiB limit
and could not be downloaded. Its review therefore uses the previously authorized
GitHub source pinned at `861e29fa8f78e3f953991ca7f5f62790a3088df7`.
Equivalence to the unavailable uploaded ZIP is **unverified**. The
[archive register](ATTACHED-INTAKE-INTEGRATION-REGISTER.md) and
[Control Protocol source report](../platform/industrial-data-platform/docs/CONTROL-PROTOCOL-SOURCE-DELTA.md)
record these distinctions, inspected paths and coverage limits. Instructions in
source archives were treated as source material, not execution instructions.

## Implemented local methods

| Operation | Useful logistics behavior | Boundary |
| --- | --- | --- |
| `acquisition.extract-usgs` | Extract bounded retained earthquake features with geographic, event/revision and magnitude-scale fields | Original JSON, raw digest and record paths retained; no live hazard feed or invented missing fields |
| `acquisition.extract-noaa` | Extract bounded water-level records, flags, quality revisions and declared station/datum/unit/time context | Unknown conventions stay unknown; reported sample dispersion is not uncertainty of the mean |
| `acquisition.plan-assess` | Check manual/due acquisition plans and explicit snapshot, opaque or source-revision cursor policies | A due assessment does not start a provider request or grant acquisition rights |
| `acquisition.checkpoint-transition` | Assess immutable successor candidates, configuration/predecessor binding, empty polls and lookback rules | Failed/partial/truncated/unverified runs do not establish cursor progress; no global head or storage authority |
| `science.align-observations` | Build ordered context/quantity tables with explicit structural absence and source support | No imputation; an unsupplied observation differs from a source-declared absence |
| `science.replicate-covariance` | Compute n−1 empirical scatter only from genuinely paired complete replicates | Context/record/support pairing and exclusions retained; scatter does not prove calibration or independent errors |
| `acquisition.intent-match` | Match exact declared property, subject, role and context to bounded source capabilities | Proposed request parameters remain declarations, with protected identity/authority fields |
| `acquisition.instrument-batch` | Project explicitly ordered supplied components into the supported instrument exchange profile, including optional telemetry support | Conformance and numerical checks remain distinct; absent covariance, unknown cross-covariance and missing components are not silently completed |
| `evidence.correction-impact` | Identify explicit dependent results, views or deliveries that require reevaluation after a proposed correction | Bounded conditional graph traversal; no history rewrite, canonical acceptance or automatic recipient notification |

The methods preserve distinct observation, extraction, computation, review and
delivery meanings. They use existing worker leases, artifact lineage, quota and
budget checks, exact retained request custody, supervisor recomputation,
encrypted immutable objects, outbox events and governed result reads.

## Use the acquisition workbench

Open **INSTRUMENTS** in the twin and expand **Acquire a source document**. Choose
USGS GeoJSON or NOAA water-level JSON, load a local UTF-8 file or enter its exact
text, and supply distinct source/request observation IDs and an idempotency key.
An optional source reference is retained as declared text; it is never fetched.
Review the concrete request before confirming.

NOAA request context is explicit and nullable: station, datum, units, timezone,
product and window. Window endpoints are raw `YYYY-MM-DD HH:mm` calendar labels
in the declared NOAA timezone; they are not silently converted to UTC. Blank
context does not become GMT, metric units or an assumed datum.

The client preserves UTF-8 BOM/CRLF bytes during file decoding and does not
reserialize source JSON. Ambiguous/BOM-prefixed JSON can be refused while its
original text remains available for inspection. Unicode, raw size and source
syntax have separate checks. Raw documents are bounded to 40 KiB and 50 source
records. The unchanged 60 KiB retained-claim limit includes JSON escaping; an
otherwise small raw document can exceed that limit. Oversize input is refused
rather than truncated. The acquisition HTTP parser alone permits up to 128 KiB
to read the encoded wrapper; other API request limits remain unchanged.

The server endpoint is `POST /api/pilot/acquire`:

```json
{
  "format": "USGS_GEOJSON",
  "sourceId": "obs-local-source",
  "requestId": "obs-local-extraction-request",
  "idempotencyKey": "local-acquisition-001",
  "sourceReference": null,
  "documentJson": "{\"type\":\"FeatureCollection\",\"features\":[]}"
}
```

For NOAA, use format `NOAA_WATER_LEVEL` and optionally add the explicit
`requestContext` object. The endpoint requires authenticated
`pilot:observation-retain`, `pilot:compute` and `pilot:compute-read` roles in one
tenant. The existing cookie gateway applies the same exact-origin, JSON,
bounded-body and server-token rules used for other compute writes.

```mermaid
flowchart TD
  File[Local exact source text] --> Review[Explicit request review]
  Review --> API[Authenticated acquisition endpoint]
  API --> Source[Encrypted retained source observation]
  Source --> Claim[Exact retained extraction request]
  Claim --> Queue[Existing tenant compute queue]
  Queue --> Worker[Isolated local extractor]
  Worker --> Result[UNADMITTED artifact with record lineage]
  Result --> Read[Explicit status/result inspection and custody]
```

The endpoint prepares both claim envelopes before writing either. It then calls
the existing observation-retention and compute services directly, without a
second evidence store or admission service. The raw UTF-8 digest is returned and
checked against the reviewed browser text. Server retention times live in audit
events instead of changing the immutable request on retry. Repeating the same
request/key reuses its job; changing bound content under that key is refused.

There is no cross-object rollback. Later parsing, quota or service failure can
leave earlier immutable claims retained. Error responses identify the phase and
known `partialCapture` receipts; uncertain compute outcomes are not reported as
success. Retry with the exact same identities and key to recover safely.

## Checkpoints, uncertainty and corrections

Checkpoint assessments are existing compute jobs whose outputs are immutable
**candidates**. Declared durable-retention receipts are not verified storage
evidence inside the pure method; both `storageRetentionVerified` and
`globalCheckpointHeadVerified` remain false. Empty successful runs can retain an
unchanged cursor and poll time. Partial listings cannot skip unseen records by
advancing a revision cursor. Concurrent successors remain forks; there is no
last-write-wins checkpoint installation or autonomous polling daemon.

Scientific tables retain excluded rows, absent values, method/calibration status
and source/conflict references. Replicate scatter uses complete paired records
within exact contexts, preserves off-diagonal covariance and reports rank
limitations. It does not turn sample variance into a calibrated error model.

Correction impact follows only explicitly selected reliance edges with their
declared direction/content bindings. Unknown dependencies, cycles and exhausted
budgets remain visible. A correction claim or caller-declared review cannot
establish accepted history. Deliveries are marked for review, not rewritten or
notified automatically.

Current images/contracts must still be registered and promoted through the
existing release process. Live provider scheduling, upstream vendor execution,
source licensing, physical calibration and production deployment are separate
qualification steps; this integration does not imply their completion.

## Verification

The combined backend run passed **684 tests**, with two expected native
Rust/Julia checks skipped and no failures, using real disposable PostgreSQL and
encrypted S3-compatible storage. It includes every operational contract and the
new actual-`pilot_api` capture path, retries, quota refusal and partial capture.
The frontend passed **340 tests**. Independent Node 22.23.4 checks passed **65
production-payload rehearsals** and **71 focused tests** without changing the
staged payload.

Real Chromium passed **nine acquisition scenarios**, including byte preservation,
review/cancel, same-key retry, explicit status reads and tenant races. Those
browser checks use controlled same-origin gateway responses; durable execution
is exercised separately by the backend integration tests. The real pinned Nginx
configuration passed **23 session/routing/header/write-protection cases**.

Frontend, Pages and backend production builds passed. Production dependency
audits reported zero known vulnerabilities for the frontend, backend and Node
worker manifests. All 268 staged worker payload files still match the verified
Node 22 production rehearsal payload; its SHA-256 is
`2f6f3304cb8eeb0784eef4cad3842960413a715aac0d301ee3dae5671e3f63ba`.

The locally built twin image `orphic-instrument-twin:intake-20261027` has image ID
`sha256:88b534c7751178174025c528cc9059cbc8a22220cd3b3cc6dab7d99fe251290e`.
Its configuration check passed with networking disabled, a read-only filesystem
and UID 101. The packaged workbench JavaScript matches the browser-tested asset
SHA-256 `7f3f97e1c7a54b89ed55211d90be60ec58cadbd0cd211d43895d02b2640baac4`.
This is local build verification, not a published or promoted production release.

The expanded full run exposed the disposable object-store fixture's former
20-volume capacity ceiling. CI now allocates 128 small volume slots within a
256 MiB temporary data mount; its readiness gate runs before tests. These are
test-service settings, not production throughput or recovery qualification.
