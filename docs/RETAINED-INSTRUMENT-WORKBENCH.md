# Retained instrument workbench

> Current inventory: the counts below describe this document’s earlier workbench checkpoint. Use the [generated source catalogue](CURRENT-CAPABILITY-INVENTORY.json) and [current implementation register](DOCUMENTATION-IMPLEMENTATION-2026-10-29.md). Existing fixture/replay evidence retains its original scope.

The pasted CIW specification now has seven additional built-in operations and a
browser workbench over the existing Orphic evidence, computation and storage
services. The oscillator belongs to CIW; it is not counted as another repository.
The catalogue contains **87 transformations: 84 Node and three other runtimes**;
**76 operational contracts** use exact retained request/source custody.

Open `instrument-workbench.html` through the authenticated twin gateway, or choose
**INSTRUMENTS** in the twin's command bar. Existing twin, scene and industrial
views remain available. The [mechanism register](../platform/industrial-data-platform/docs/RETAINED-INSTRUMENT-WORKBENCH-REGISTER.md)
records pinned source documents, actual local methods and qualification limits.

| Local operation | Implemented behavior | Qualification boundary |
| --- | --- | --- |
| `simulation.oscillator` | Bounded underdamped analytical oscillator, retained q/v/energy samples, full propagated and cross-time covariance when supplied | Synthetic declared model; playback reads retained samples and never executes a job |
| `geometry.curvature-transfer` | Constant-curvature Jacobi RK4 transfer plus separate closed-form reference, determinants and error diagnostics | Flat-lattice, spherical and curved-transfer methods retain separate contracts; no inferred physical geometry |
| `exchange.inspect-artifact` | Bounded read-only inspection of three supported `notation.instrument.*` core profiles | Export conformance does not attest producer execution, identity conventions or independent verification |
| `exchange.map-measurement` | Explicitly ordered measurement/covariance mapping with declared units, frame, basis, support and applicability | No implicit rotation, resampling, unit conversion or independence; absent covariance stays null |
| `instrumentation.calibrated-process` | Clock/calibration applicability, declared full post-calibration covariance, correlated reservoir snapshot, observability and innovation checks | Nominal alignment under stationary hold; supplied cross-channel covariance is not claimed as raw six-variable propagation |
| `instrumentation.identified-design` | Recomputed calibrated inputs, fully observed fitting with separate holdout, fitted-model observability, conditional prediction, sensor ranking and distinct computation budget | Parameter/model uncertainty remains unknown; conservation candidates do not replace the original posterior used for design |
| `instrumentation.replay-check` | Fresh invocation over exact retained inputs, with numerical, exact-output and software comparisons reported separately | The original remains immutable; equality establishes neither physical validity nor independent verification |

## One workbench, distinct actions

The workbench loads no source or job automatically. Operators can inspect the
local catalogue, import bounded retained-observation references, inspect a run's
status, load its retained result, and examine typed values, matrices and sampled
oscillator traces. Imported references are labelled unverified until the server
checks retained custody. Rendering uses text and bounded numeric views rather
than executing foreign artifact code or following artifact-supplied URLs.

Evidence, operation/version, execution/job, result and verification identities
have separate display fields. Pending, retried, dead-letter and cancelled runs
can be inspected without asking for a successful result. Playback advances only
the retained trace cursor. It does not synthesize intermediate physical states.

Replay and new computation require an explicit detail review and confirmation.
Advanced submission first retains the exact operator request, then submits its
source and request bindings through the existing compute API. Tenant changes
clear prior selections and drafts; stale asynchronous responses cannot refill
another tenant's view. Browser access tokens are never stored in URLs, build
variables or browser storage.

The static Pages build includes the workbench shell and local import/inspection
code. Server operations require the matching authenticated same-origin gateway;
a static host alone does not provide identity, storage or execution services.

## Retention and replay

```mermaid
flowchart TD
  Source[Exact retained source and request observations] --> Submit[Existing compute admission]
  Submit --> Job[Durable tenant job]
  Submit --> Manifest[Immutable submission custody manifest]
  Job --> Original[Original encrypted result]
  Original --> Read[Read-only inspection and receipt]
  Original --> Review[Explicit replay review]
  Manifest --> Review
  Review --> Fresh[New invocation, request and job]
  Fresh --> Worker[Existing isolated local worker]
  Worker --> Compare[Separate content and software comparisons]
  Compare --> Result[New retained result and read custody]
```

Submission custody lives at
`compute/<jobId>/inputs/<inputDigest>.json` in the existing tenant object store.
Its payload, source/request references and parameters are checked against the
durable job's input and parameter digests. A custody-write failure can leave one
otherwise valid queued job; retrying the same original idempotency key repairs
the manifest and returns that same job. This manifest supports replay custody;
it is not a second admission service or a new input-execution gate.

`POST /api/pilot/replay` accepts `{ "jobId": "...", "idempotencyKey": "..." }`.
It requires `pilot:compute`, `pilot:compute-read` and
`pilot:observation-retain` in the authenticated tenant. It loads the succeeded
original job, verifies its full encrypted result and exact retained bindings,
retains a fresh replay request, then uses existing compute admission. Different
keys create distinct invocations/jobs/results; the same key retries the same
invocation. GET inspection never enqueues work.

The replay request uses compact comparison commitments instead of embedding the
full original result. This permits the identified-design result above the 60 KiB
request limit to be replayed without raising that limit. The original full result
remains in its original encrypted object. The numerical kernel labels these
commitments as declarations; the authenticated route performs the actual custody
verification. Missing original source/software bindings are not inferred from
matching numbers. Historical jobs without a recoverable submission-custody
manifest remain readable and receive an explicit replay refusal.

Local composed execution has an acyclic maximum call depth of four. Named
workflows have fixed child methods. Explicit investigation bindings and replay
cannot create a recursive operation scheduler.

## Gateway and deployment configuration

The twin gateway proxies only the exact instrument catalogue, observations,
compute and replay routes in addition to its existing twin projection route.
It obtains the bearer token through the internal OIDC session check, discards
browser identity headers, and removes cookies before forwarding to the platform.
POST requires a matching Origin and JSON content type; request bodies are bounded.
Unconfigured API paths return an API refusal instead of an HTML fallback.

The catalogue's restricted PostgreSQL capability now permits only the exact
catalogue purpose/resource. Its audit must link the same tenant, subject, digest
and result count to an existing read receipt. Tests use an actual `pilot_api`
connection. Existing installations must rerun the privileged schema installer
to apply these `CREATE OR REPLACE` capability definitions; the relational schema
version remains `0005`. Register the current contracts and qualify current
immutable images through the existing release process before deployment.

Hosted CI now creates separate disposable databases for queue, API, replay and
catalogue checks plus a pinned S3-compatible test service, so these integration
tests are enabled instead of silently skipped there. Local verification uses the
same boundaries; a hosted CI result is a separate observation.

Run the real gateway routing/header/write-protection check with Docker:

```bash
python3 scripts/verify-instrument-gateway.py --output /tmp/instrument-gateway-proof.json
```

It runs the actual pinned Nginx configuration against synthetic identity/API
peers on a dedicated bridge with only a loopback listener, then removes them.
This checks routing and write protection; real OIDC verification and durable
execution are covered by separate platform integration tests.

The application and public Pages builds contain the new workbench. Final-image
qualification now requires its HTML and shared gateway include, and the platform
image must retain the source files needed by catalogue/replay inspection. No
production image release, hardware acquisition, general GNSS/RTK processing,
automatic equipment control or independent scientific qualification is asserted
by this source integration.

## Initial verification at revision 3af991c

- Full backend suite: **603 passed**, two expected native Rust/Julia checks
  skipped, no failures; real temporary PostgreSQL/S3 services and restricted
  `pilot_api` sessions exercised all 48 operational contracts and replay recovery.
- Frontend: **335 tests passed**; Chromium passed **11 interaction and layout
  checks**, including confirmation/cancellation, retained playback, hostile-text
  rendering and stale tenant-response refusal. Browser gateway responses were
  controlled fixtures; durable backend execution was tested separately.
- Actual Node 22.23.4: **56 production-payload CLI rehearsals** and **49 focused
  checks** passed; staged worker files remained unchanged.
- Actual pinned Nginx: **19 routing/header/write-protection cases passed**.
- Both application builds and the four-entry Pages build passed, along with
  TypeScript, ESLint, seven report tests, two Python tests and all three production
  dependency audits. The standalone application includes exact matches for all
  59 catalogue entrypoint files.
- The artifact-only twin image `orphic-instrument-twin:20261027` was built locally
  as `sha256:971c788f8b72f4e7c6d9c7cd2968766852ddfb33477fbd4af962e2cd2c41a4fb`.
  Its workbench JavaScript matches the browser-tested bytes; its files and Nginx
  configuration passed checks as unprivileged UID 101. This is local image
  evidence, not a promoted six-image release.
