# Orphic Systems Operating Workspace

The default entry is now **one control panel and query/command terminal**. It connects the geographic twin, 3D scenes, scientific instruments, temporal state, package delivery/corrections, action reviews and run inspection through the existing governed backend. The retained geographic client is available at `twin.html`.

The shared catalog currently declares **107 capability definitions and 108 implementation bindings**, including bounded vehicle-routing checks/search, terminal-event simulation, [resin shipment assessment](docs/RESIN-SHIPMENT-ASSESSMENT.md), [linked material/tooling/machine readiness](docs/COUPLED-MOLDING-OPERATING-MODEL.md) and [governed economic scenarios and operational records](docs/GOVERNED-ECONOMIC-SCENARIOS.md). Runtime, retained source, tenant, permission and review checks still determine whether a particular invocation can execute or release data. Model-generated, simulated and observed records keep their separate provenance. This is development/pilot machinery; production qualification remains open.

The [unified platform acceptance command](docs/UNIFIED-PLATFORM-ACCEPTANCE.md) builds and audits the local stack, then requires fresh consecutive browser/API/storage/worker workflows, including explicit Node/Julia implementation interchange. Its retained results distinguish host verification from complete-image, recovery and physical qualification.

The [current local qualification](docs/evidence/economic-platform-ten-runs-v1/README.md), tested at `fb9e8a0`, passed ten fresh consecutive runs: 58 browser checks per run, 160 distinct first-attempt jobs, and zero failed/retried jobs or skipped workers. Preflight passed 403 frontend and 1,475 backend tests; two complete-image qualification gates remain explicitly excluded.

The [retained ten-run checkpoint](docs/evidence/unified-platform-ten-runs-v1/README.md) passed at clean source `9481ba5`: 110 distinct first-attempt jobs across ten fresh operator workflows, with all four worker languages, publication and cleanup verified. Each run passed 53 browser checks; the source and compiled artifacts remained unchanged throughout the series.

Start with the [governed capability platform and status graph](docs/GOVERNED-COMPUTATIONAL-PLATFORM.md), [current system map](docs/CURRENT-STATE.md), [category/language/gate/pipeline register](docs/SYSTEM-CAPABILITY-REGISTER.md), [unified operating model and command reference](docs/UNIFIED-OPERATING-WORKSPACE.md), [local completion register](docs/LOCAL-COMPLETION.md), [archive comparison](docs/UPLOADED-SYSTEM-COMPARISON.md) and [gateway contract](docs/CONTROL-PANEL-GATEWAY.md).

```bash
npm ci
npm run scene:assets
npm run dev
# Open the local address Vite prints. The root page is the control panel.
```

Development API routes proxy only to loopback backend port 4317 and the separate reviewer on 4318. Those services need their configured local PostgreSQL, object storage and authenticated runtime/session. The production gateway uses its existing OIDC cookie session and server-supplied tokens. Opening the control panel makes no backend requests. Static hosting includes all visual workspaces and pinned display models; authenticated APIs require the server stack.

Try `help`, `catalog`, `open twin`, `method <operation-id>` or `status <job-id>`. `stage <target>` previews the exact JSON editor body. Package delivery is also previewed because its GET records a release. Every action retains the existing server authority checks.

The inspector's fresh export reopens the selected resource with current permissions and records linked export custody. It requires `pilot:export` plus the original resource permissions; a delivered package rechecks its recipient grant and reviews. A bounded read-only MCP HTTP profile uses the same retained-read boundary. See the [read-surface map](docs/READ-SURFACE-COVERAGE.md) for exact scope and remaining work.

Part of **Notation Systems' computational instrumentation and evidence infrastructure** for industrial and cyber-physical systems.

[Diagram atlas](https://github.com/atomtrapping/Notations-Systems-Terminal/blob/main/docs/DIAGRAMS.md) · [Stack map](https://github.com/atomtrapping/Notations-Systems-Terminal/blob/main/docs/STACK.md) · [Component role and interfaces](docs/STACK_ROLE.md)

**The geographic view remains a read-only projection. The shared control panel reaches explicit governed API actions.**

The repository mounts the governed Industrial Data Platform under `platform/industrial-data-platform`, preserving both Git histories. A validated `twin.world-projection.v1` seam connects encrypted tenant projections to this browser without granting the visualization evidence, admission, review, or execution authority. See the [integrated system contract](docs/INTEGRATED-SYSTEM.md), [macro system model](docs/MACRO-SYSTEM-MODEL.md), [next-gen UX study](docs/NEXT-GEN-UX-STUDY.md), [3D pipeline reference study](docs/3D-GEOSPATIAL-REFERENCE-STUDY.md), and [three-geospatial rendering study](docs/THREE-GEOSPATIAL-STUDY.md).

Geospatial State Visualization is the geographic inspection client in Notation
Systems' computational instrumentation stack. It projects provider-supplied
state onto a Three.js globe, keeping entity identity, source provenance, time,
and geometry basis visible alongside the result. It does not retain or govern
canonical evidence, execute scientific workloads, or implement a general-purpose
rendering engine.

**Status: integrated, production-shaped pilot system; deployment qualification remains open.**
Facilities, four transport modes (road, rail, maritime, air), commodity-flow
particles, a timeline, entity inspectors, search, and view commands are present.
The deterministic synthetic provider remains the safe default. An authenticated,
tenant-bound governed provider, encrypted retained projections, audit/read receipts,
supervised platform services, and a containerized same-origin twin are implemented.
Production identity, storage, source rights, recovery evidence, monitoring evidence,
and pilot acceptance must still be supplied in a deployed environment.

## Static hosting

This is the intended Pages address, not a verified live demo. Current hosted runs end in startup failure and the repository reports Pages disabled; no hosted deployment is claimed. Local builds are a separate verification boundary.

The GitHub Pages workflow builds the shared control panel and retained visual workspaces for:

<https://orphicsystems.github.io/Orphic-Real-Time-System/>

Every `main` deployment waits for the twin and governed-platform CI jobs to
pass. The Pages artifact uses repository-relative URLs, includes the
checksum-pinned attributed scene models, and excludes the internal industrial
review payload. The source-review entry remains a fail-closed shell outside its
required loopback installation. The authenticated platform, workers,
PostgreSQL, object storage, and monitoring stack are deployed from
`platform/industrial-data-platform/deploy/pilot/compose.yml`; GitHub Pages does
not run those server processes.

```mermaid
flowchart TD
  P["Synthetic provider snapshot"] --> V{"Validate identity and records"}
  V -->|"invalid or superseded"| R["Keep previous active snapshot"]
  V -->|"eligible replacement"| S["Immutable WorldStore"]
  S --> T["Checked state and comparisons"]
  C["Explicit simulation cursor"] --> T
  T --> G["Globe, timeline and inspector"]
  U["View commands"] --> G
```

The arrows describe local read and projection paths. Provenance, geometry basis
and declared times stay attached to displayed records. View controls change the
presentation; there is no canonical-state write or evidence-admission path.

![Geospatial State Visualization — global network view](docs/media/global.png)

| Night-side economy | Route inspector |
| --- | --- |
| ![Asia at night](docs/media/asia-night.png) | ![Route inspector](docs/media/route-inspector.png) |

The screenshots retain the earlier display branding; they illustrate the same
synthetic client.

## Organization

**Notation Systems Inc.** is the parent organization in the owner-declared
parent/child company hierarchy. It is a scientific computing and systems
engineering company developing computational instruments, software and
interactive environments for understanding and building physical and virtual
systems.

Its development direction connects measurement, state estimation and sensor
fusion, scientific modelling, simulation and execution, from materials and
machines to interactive worlds. Each repository's implemented capabilities and
qualification limits remain those documented for that component.

| Activity area | Focus |
| --- | --- |
| **Notations Gaming** | Games, graphics, world building, interactive environments and gameplay simulation. |
| **Notations Manufacturing** | Design, machinery integration, process development, fabrication and production systems. |
| **Notations Laboratories** | Research and experimental validation in scientific computing, measurement, physics and chemistry modelling, materials and simulation. |

Geospatial State Visualization is shared geographic inspection infrastructure
across these companies. It presents supplied state through its checked provider
boundary and retains the current synthetic demonstration scope.

Evidence, operation, execution and verification identities remain separate.
Game and simulation state do not acquire industrial evidence or canonical-state
authority through shared tooling. Cross-company handoffs use explicit contracts
and the existing admission, execution and release boundaries.

Scientific and industrial applications require calibration, uncertainty,
repeatability, validation and documented operating envelopes appropriate to the
application. Simulation alone does not validate a physical model or authorize
machinery control. Gaming prioritizes interaction, visual quality and play;
reusable simulations do not make gameplay state scientific evidence.

## Responsibility in the stack

| Component | Responsibility |
| --- | --- |
| [Provenance-Preserving Data Acquisition](https://github.com/atomtrapping/Notations-Data-Intake) | Acquire source material and retain observation lineage. |
| [Evidence and State Management](https://github.com/atomtrapping/Notations-State-Ledger) | Retain and govern evidence, versioned state, admission, and release. |
| [Scientific Computation Runtime](https://github.com/atomtrapping/Notations-Compute-Runtime) | Specify, dispatch, and record declared scientific computations. |
| [Notations Engineering Terminal (CIW)](https://github.com/atomtrapping/Notations-Systems-Terminal) | Operate and inspect instruments through the existing CIW sessions and adapters. |
| [Geospatial Systems Compiler (GSC)](https://github.com/atomtrapping/Notations-FrameMapper-RunTime) | Browser presentation and representation-compilation project, formerly Payload Terminal V0; integration of this client's globe and provider boundary is a development target. |
| **Geospatial State Visualization** | Project geographic state through a provider interface for read-only inspection. |

These are responsibility boundaries, not a claim that cross-repository adapters
are connected in this build. View commands change camera, selection, layers, or
playback; they do not admit evidence or commit canonical state.

GSC remains separately maintained from ESM and the engineering workbench.
Combining visualization components must preserve this client's checked provider
boundary and synthetic-data labels; it must not create another evidence store,
scientific runtime, or workbench. This README update does not implement that
integration or change this repository's current project title.

## Synthetic data and provenance

Every domain record in the supplied snapshot carries
`provenance.source: 'synthetic:demo'`. The demo makes no claims about actual
shipments, facility utilization, or route conditions. The provenance check
executes the dataset and checks source-field presence; it does not validate
source authenticity or physical accuracy. Background map topology is described
separately in the architecture document.

The inspector presents record provenance, assertions, observations, and derived
deviations. Geometry basis remains distinct from route identity. Source-known
time (`knownAt`) and validity time (`validFrom` / `validTo`) remain distinct
fields. The persistent status chip labels this build as synthetic.

## Quickstart

Use Node.js 24 or newer so the existing provenance script can execute erasable
TypeScript directly. Clone the current repository location:

```sh
git clone https://github.com/orphicsystems/Orphic-Real-Time-System.git
cd Orphic-Real-Time-System
npm ci
npm run dev      # Vite dev server
npm run build    # runs check, then production build
npm run check    # seam + provenance + types
npm test         # Node 24 provider, comparison and view-tool regressions
```

### Backend, ingestion, and integrated stack

The governed backend and ingestion system lives in
`platform/industrial-data-platform`. Root commands keep installation and
operation discoverable:

```sh
npm run backend:install  # exact backend lockfile
npm run backend:check    # types, Python/Rust/Julia/Node tests, inspection, build
npm run backend:dev      # backend on http://localhost:4317
npm run stack:config     # validate the complete deployment topology
npm run stack:postgres   # start the database and wait for readiness
npm run stack:install    # apply schemas, roles, catalogs, and pilot configuration
npm run stack:up         # twin :4320, backend :4317, reviewer :4318, workers/storage
npm run stack:status
```

The complete stack requires the pilot environment and secret files described
in [`platform/industrial-data-platform/deploy/pilot/README.md`](platform/industrial-data-platform/deploy/pilot/README.md).
The backend/frontend seam is exercised in CI with the real backend projection
producer and browser provider, including tenant identity, request purpose,
canonical digest, CRS, full entity-state coverage, and deterministic reads.

`npm run check` runs the following checks and fails the build on any violation:

| Check | Script | What it enforces |
|---|---|---|
| Seam | `scripts/check-seam.mjs` | `src/data/**` is renderer-blind: no bare-module imports, no relative imports escaping the data layer (only the pure kernels `src/core/events.ts` and `src/core/time.ts` are allowed). |
| Provenance | `scripts/validate-provenance.mjs` | Executes the real synthetic dataset and fails on any record missing `provenance.source`. |
| Runtime boundary | `node --test tests/*.test.mjs` | Validated, immutable snapshot replacement; identity/reference/time/unit eligibility; explicit comparison refusals; strict view-tool inputs. |
| Types | `tsc --noEmit` | TypeScript strict mode across the whole tree. |

The provider boundary now validates and detaches snapshots before atomic
replacement. Comparisons require an explicit knowledge cutoff and half-open
event-time window; missing or different units are not converted implicitly,
and a zero assertion has an undefined (`null`) ratio. See
[`docs/PROVIDER_BOUNDARY.md`](docs/PROVIDER_BOUNDARY.md) for API changes and limits.

## Controls & interaction

- **Drag** — rotate the globe
- **Wheel** — zoom (altitude drives level of detail and progressive disclosure)
- **Click** — select a facility, route, or flow; click a country to open its summary
- **`/`** — focus the command bar / search
- **Space** — play / pause simulation time
- Command examples: `find toronto` · `show maritime` · `show bottlenecks` · `follow the load`

## Layer reference

Layers are grouped as declared in `src/app/api.ts` (`LayerDef` / `LayerId`):

| Group | Layer ids |
|---|---|
| WORLD | `world.countries` · `world.cities` · `world.terrain` · `world.nightlights` |
| TRANSPORT | `transport.road` · `transport.rail` · `transport.maritime` · `transport.air` |
| INFRASTRUCTURE | `infra.ports` · `infra.airports` · `infra.rail_terminals` · `infra.warehouses` · `infra.industrial` |
| ECONOMY | `economy.production` · `economy.demand` · `economy.inventory` · `economy.flows` |
| INTELLIGENCE | `intel.bottlenecks` · `intel.constraints` · `intel.anomalies` · `intel.dependencies` · `intel.risk` |

## Command reference

The command bar accepts a small, forgiving grammar (`src/app/commands.ts`).
Main verbs:

| Command | Effect |
|---|---|
| `find <name>` / `goto <name>` | Search entities and cinematically focus the best match. Bare text falls through to search. |
| `show <layer>` / `hide <layer>` | Toggle a layer by alias (`maritime`, `ports`, `bottlenecks`, ...). `show everything`, `show corridors` toggle groups. |
| `show <commodity> flows` | Match flows by commodity (e.g. `show copper flows`), enable flow mode, focus the first match. |
| `flows on` / `flows off` | Toggle flow-particle mode. |
| `play` / `pause` / `now` | Simulation clock control; `now` jumps to the dataset's regime boundary. |
| `speed 1h` / `speed 6h` / `speed 24h` | Sim-hours per wall-second. |
| `compare <a> vs <b>` | Compare two routes: distance, promised duration, live utilization. |
| `world` / `freight` / `trade` / `commodities` / `network` / `exceptions` | View presets. |
| `follow the load` | Cinematic multimodal demo scenario; `stop` / `exit` ends it. |
| `help` | Print the verb summary. |

## Architecture

The engineering record — the data/render seam, provenance discipline, the
Assertion/Observation/Deviation model, the provider interface, the rendering
pipeline, and the temporal model — lives in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Naming and compatibility

The repository was previously named `PayloadOS-Render-Engine`. The technical
name identifies its visualization responsibility. The local package name
`payload-earth`, browser API `window.payloadEarth`, CSS namespaces, record and
operation IDs, and source values such as `payload:spatial` remain compatible.
A repository rename does not rewrite schema identity, evidence, execution
records, or retained runtime pins.

The surrounding workbench's current project title is **Notations Engineering
Terminal**, with `ciw` retained as its package, command, and contract namespace.
**Geospatial Systems Compiler** is the current title of the former **Payload
Terminal V0**. These title updates do not reclassify a view as authoritative state.

## License

GNU General Public License v3.0 — see [`LICENSE`](LICENSE).
