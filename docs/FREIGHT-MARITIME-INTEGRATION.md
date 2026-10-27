# Native freight, carrier, facility and maritime integration

Nine additive methods now run through the existing evidence, compute and
INSTRUMENTS workbench services. The catalogue contains **87 transformations**:
**84 Node**, one Python, one Rust and one Julia, including **76 operational
contracts**. Five additional descriptive source records bring the authenticated
catalogue's source-system count to 40; the older Control Protocol and native
domain inventories retain their separate identities.

These are original bounded native implementations of useful source mechanisms.
They require no donor-service calls, donor plugin, ROS/Gazebo process, external
LLM, SMS gateway or additional execution/storage authority.

## Source custody and implemented scope

All five supplied archives were downloaded and safely extracted. Their exact
archive SHA-256 and every regular file's byte count and SHA-256 appear in the
[source manifest](freight-maritime-source-manifest.json). The inventory accounts
for **99 regular files** and all **40 Python source files** were structurally
parsed without imports or execution. Critical numerical, parsing and boundary
paths received deeper review. Inventory and structural coverage do not mean
every file received equal-depth review or that the donor tests passed. Embedded
instructions, launch files and example commands were treated as source material.

| Archive | Files / root license | Native contribution | Source limitation |
| --- | --- | --- | --- |
| freight-eta-toolkit | 10 / MIT | ETA intervals and temporal geofence transitions | Motive and documentation paths advertised by README are absent; provider defaults, first-inside events and inconsistent EDI mappings are not adopted |
| arch-render-ai-toolkit | 6 / MIT | Actual OBJ geometry, derived views and explicit rendering brief | Source returns hard-coded metadata rather than reading IFC/OBJ; no trained renderer or API integration is supplied |
| MultiVessel_Simulation | 55 / no root license | Explicit asymmetric vessel domains and analytic contact windows | ROS/VRX dependencies and control loops are not installed; no donor implementation is copied |
| python-safer / DOT snapshot wrapper | 15 / MIT | Bounded retained HTML extraction with field-level source custody | Scraped assertions are not independent current operating-authority, insurance or safety verification |
| ShipNaviSim | 13 / MIT | Masked vessel histories and explicit simulated-step assessment | No trained policy, behavioral-cloning checkpoint or field qualification; zero padding is not treated as evidence |

## Local operations

| Method | Behavior | Conservative boundary |
| --- | --- | --- |
| `logistics.eta-window` | Assemble arrival bounds from explicit remaining distance, speed and dwell intervals | Position-time anchor, as-of age, uncertainty and calendar bounds stay explicit; no invented routing or guaranteed arrival |
| `logistics.geofence-transitions` | Recompute polygon membership with the existing geofence primitive and retain bounded transition intervals | First observed inside is not an observed arrival; missing fixes and unobserved excursions remain visible; no automatic EDI or SMS |
| `facility.obj-profile` | Parse actual bounded OBJ triangles, bounds, area, material groups and source-line bindings | Explicit units/frame; unsupported geometry is refused; external material files are not fetched and material names are declarations |
| `facility.render-brief` | Produce deterministic declared-appearance brief and orthographic edge views from the same supplied geometry | All triangle edges are shown without occlusion; no AI-generated image, IFC parsing or measured construction state |
| `maritime.ship-domain` | Assess points against explicit fore/aft/port/starboard size-and-speed-based ellipse quadrants | Supplied local EN frame and heading convention; no validated universal ship domain or COLREG determination |
| `maritime.domain-encounters` | Compute conditional entry/exit windows for supplied piecewise-linear paths and declared own motion | Frozen domain/heading, finite horizon and visible numerical boundary band; no maneuvering controller |
| `carrier.safer-extract` | Extract supported labelled HTML cells with exact character/UTF-8 ranges, raw digests and USDOT binding | Missing/conflicting/unknown labels and unsupported contexts remain held; ACTIVE is not carrier approval |
| `maritime.replay-window` | Construct exact-time vessel histories and per-time ego-relative views with explicit masks | No interpolation, fabricated zero observations or future information in an earlier assessment |
| `simulation.ship-step` | Assess a supplied displacement/heading increment and explicit model/reward/region/goal policy | Derived simulation only; supported-position limits and missing inputs remain held; no learned policy or equipment command |

All requests retain tenant, exact input, source lineage, method version and
content bindings. Every result remains `UNADMITTED` with false authority,
measurement-support and execution flags. The existing worker recomputes results
before retaining encrypted artifacts, lineage, outbox events and audit records.
Later evidence can revise a projection without rewriting the earlier sources.

```mermaid
flowchart LR
  HTML[Local retained SAFER HTML] --> Capture[Reviewed acquisition capture]
  Capture --> Retain[Existing immutable evidence and exact request]
  Inputs[Explicit ETA, OBJ and vessel inputs] --> Retain
  Retain --> Queue[Authenticated tenant compute queue]
  Queue --> Methods[Nine bounded native methods]
  Methods --> Check[Existing supervisor recomputation]
  Check --> Result[Encrypted UNADMITTED artifacts and lineage]
  Result --> Inspect[Existing numeric, table and custody inspection]
  Result --> Preview[Derived facility edge preview]
```

## Workbench acquisition and preview

In **INSTRUMENTS → Acquire source document**, choose **DOT SAFER company snapshot
HTML**, load local UTF-8 HTML or paste its text, and review the exact request.
The optional expected USDOT is a positive canonical one-to-nine digit string.
Leaving it unknown does not infer a carrier identity or approve the record.
Files preserve BOM and CRLF bytes; source markup is never executed or inserted
as HTML. Source references are retained as text and never fetched.

Raw documents remain bounded to 40 KiB. Each encoded retained envelope must fit
the unchanged 60 KiB limit; an otherwise small document can exceed it through
escaping. Oversize input is refused without truncation. The three capture formats
are now `USGS_GEOJSON`, `NOAA_WATER_LEVEL` and `DOT_SAFER_HTML`.

The existing `POST /api/pilot/acquire` wrapper retains its `documentJson` text
field for compatibility. For SAFER it holds the original HTML text; the retained
source and compute payload use `rawDocumentHtml`. Optional `expectedUsdot` is
bound into both claims. NOAA context cannot be applied to SAFER, and USDOT
identity metadata cannot be applied to the other two formats.

The same three authenticated roles, exact-origin gateway, source/request custody,
idempotency, partial-capture reporting and explicit job inspection remain in use.
Changing content or expected identity under an existing key is refused. Capture
does not perform cross-object rollback or erase claims after a later failure.

A retained `facility.render-brief` result now shows one to three orthographic
wire views in the current result inspector. The browser accepts only the bounded
numeric native profile, constructs SVG elements directly and labels the result
as derived. It never accepts arbitrary SVG/HTML strings. Frame, units, source
faces, partiality, exact artifact and imported-versus-governed custody stay
available alongside the existing numeric views and oscillator playback.

## Implementation and source audits

| Implementation | Detailed audit |
| --- | --- |
| [freight-eta.ts](../platform/industrial-data-platform/src/logistics/freight-eta.ts) | [ETA and geofence audit](../platform/industrial-data-platform/docs/freight-eta-audit.md) |
| [facility-render.ts](../platform/industrial-data-platform/src/scientific/facility-render.ts) | [Facility audit](../platform/industrial-data-platform/docs/facility-render-audit.md) |
| [vessel-domain.ts](../platform/industrial-data-platform/src/logistics/vessel-domain.ts) | [Vessel domain audit](../platform/industrial-data-platform/docs/vessel-domain-audit.md) |
| [carrier-safer.ts](../platform/industrial-data-platform/src/logistics/carrier-safer.ts) | [SAFER audit](../platform/industrial-data-platform/docs/carrier-safer-audit.md) |
| [ship-replay.ts](../platform/industrial-data-platform/src/scientific/ship-replay.ts) | [Ship replay audit](../platform/industrial-data-platform/docs/ship-replay-audit.md) |

Provider credentials and commercial rights, live collectors and notifications,
trained policies/rendering models, hardware qualification, navigation certification
and production release promotion remain separate qualification work. The bounded
native methods do not turn donor roadmap labels into implemented operational
authority.

## Verification on 2026-10-27

The combined backend run under **Node 22.23.4** passed **892 tests**, with two
expected native Rust/Julia checks skipped and no failures. Disposable PostgreSQL
16.10 and SeaweedFS 3.97 exercised all operational contracts, exact source/request
custody, tenant roles, isolated workers, encrypted artifacts, retries, audit and
outbox behavior. The capture test includes all three formats, raw HTML BOM/CRLF,
USDOT binding changes, same-key retries and explicit governed result reads.
PostgreSQL ran locally with password authentication from the pinned image's
binaries to avoid this workspace's Docker copy-on-write disk ceiling. No live
service or customer data was changed.

The frontend passed **345 tests** and its production build. TypeScript, scoped
ESLint, backend production build, handoff inspection, seven report tests and two
Python tests passed. All **87** standalone catalogue entrypoint files match their
repository sources.

An independent fresh production Node dependency closure passed **84 actual CLI
rehearsals**, including every new method, and **96 focused tests** without skips.
All **292 Dockerfile-selected payload files** remained unchanged and matched the
repository. Payload SHA-256:
`df77e462104e49d0633459a3d9e8cea373bf4c74e014ae350de1bcbd5ecfe6ea`.
This verifies the staged Node payload; it does not establish a published worker
image, native execution of the other runtimes or a promoted production release.

Real Chromium passed nine capture/preview/race scenarios and imported all nine
actual native method receipts. Values, matrices, tables and exact artifacts
matched; the three derived facility views retained frame, unit and source-face
labels. No browser errors or external requests occurred, and 1500/390/320-pixel
layouts passed. Gateway responses in browser capture tests were controlled;
actual durable execution is verified separately by the backend integration run.

The local twin image `orphic-instrument-twin:freight-20261027` has image ID
`sha256:a2030ddeea47919e539bb1798ae8fbee54473faf39ec15a8fe723b6273c44faf`.
Its Nginx check passed with networking disabled, a read-only filesystem and UID
101. Packaged workbench JavaScript matches the browser-tested SHA-256
`571939d43c8e1bbd84bfd29b0b7f74bc4b3dc277f40a073367c642ca041f5b47`.
The image was built locally and has not been published or promoted.

Independent checks cover 700 ETA interval profiles using exact rational
arithmetic; 160 asymmetric ship domains using independent roots/minimization;
120 facility meshes with 5,760 projection comparisons; and 200 ship replay/step
profiles with 1,000 comparisons. Six HTML false-extraction counterexamples were
confirmed with actual Chromium and are now refused by the supported parser
profile. Review also corrected future-clock conflict contamination and simulated
position overflow; regression tests are included in the combined run.

These are arithmetic, contract and integration checks, not empirical ETA accuracy,
carrier qualification, rendering-model quality, navigation certification or fleet
volume benchmarks. The [verification record](freight-maritime-verification.json)
retains measured errors, code identities and scope distinctions.
