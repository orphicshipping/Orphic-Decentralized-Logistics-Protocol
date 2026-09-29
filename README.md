# Notations Real-Time Globe

**Inspect geographic entities, routes, flows and changing state through a read-only globe.**

**This checkout uses a deterministic synthetic provider, not a live global feed.** The project name describes the visualization direction; it does not establish live observations, verified forecasts or a real-time delivery guarantee.

[Quickstart](#quickstart) · [Provider boundary](docs/PROVIDER_BOUNDARY.md) · [Complete reference](DEVELOPMENT_REFERENCE.md) · [Research profile](#research-profile) · [Licence](LICENSE)

![Geospatial State Visualization — synthetic global network view](docs/media/global.png)

The screenshots retain earlier branding and show synthetic data. Facilities, road/rail/maritime/air routes, flow particles, timeline, search, inspectors and view commands are implemented. No live provider or workbench replay integration is installed in this checkout by this documentation.

## Notation Systems and Cartesian Graphics

**Notation Systems — Frontier Tooling and Instrumentation for Digital Futures.** We develop computational instruments and operational tooling connecting scientific methods, specialist computation and human expertise.

The globe projects supplied state; [NET](https://github.com/giasonpooni/Notations-Systems-Terminal) coordinates supported investigations; [FrameMapper](https://github.com/giasonpooni/Notations-FrameMapper-RunTime) owns its representations; [State Ledger](https://github.com/giasonpooni/Notations-State-Ledger) retains governed evidence and release responsibilities. These are interfaces to qualify, not a claim that every integration is connected.

**Cartesian Graphics** develops interactive worlds, simulation technology and digital IP. Shared geometry and tooling do not merge game state with industrial evidence. Public-interest tooling and private creative work do not themselves change legal status, ownership or licences. [Organization profile](https://github.com/giasonpooni/Notations-Systems-Terminal/blob/b41b84922d4963a9206202029afd1e78b9451f9c/PUBLIC_POSITIONING.md).

## Synthetic data and provenance

Supplied domain records carry `provenance.source: 'synthetic:demo'`. Identity, source-known time, validity time and geometry basis remain visible. A source label is not authentication or physical validation. The viewer validates and detaches replacement snapshots; view commands change presentation, not canonical evidence or state.

The public organization site remains a thin read-only shell with this explicitly synthetic globe as its only interactive geographic view. GSC is a repository link; PAYLOAD, LANDSHARK and TRADEWIND remain text identities, not operational launchers. Credentials, live-provider access, NET execution and ESM admission remain outside that public bundle. This update does not deploy any site.

## Quickstart

Use Node.js 24 or newer:

```sh
git clone https://github.com/giasonpooni/Notations-Real-Time-Globe.git
cd Notations-Real-Time-Globe
npm ci
npm run dev
npm run build
npm run check
npm test
```

The existing checks cover the data/render boundary, source-field presence, types and provider/comparison/view-tool behavior. They do not establish physical correctness. See [full validation details](DEVELOPMENT_REFERENCE.md#quickstart).

## Controls & interaction

Drag to rotate, wheel to zoom, click to inspect, `/` to search, and Space to play/pause the synthetic timeline. Examples: `find toronto`, `show maritime`, `follow the load`.

## Layer reference

The unchanged layer IDs and groups are listed in the [full layer reference](DEVELOPMENT_REFERENCE.md#layer-reference).

## Command reference

The [full command reference](DEVELOPMENT_REFERENCE.md#command-reference) retains all commands and their behavior. Historical/current/forecast labels are positions in synthetic time, not live claims.

## Research profile

**Question:** how can a projection make source identity, time and uncertainty inspectable without becoming a competing source of truth?

Test invalid/superseded snapshots, incompatible units, knowledge cutoffs and retained comparison semantics. Future usability and performance experiments should measure task correctness, review effort, rendering time and memory under identified data and hardware. A compelling animation is not physical validation; a software-rendered capture is not a hardware-GPU benchmark.

[Shared research protocol](https://github.com/giasonpooni/Notations-Systems-Terminal/blob/b41b84922d4963a9206202029afd1e78b9451f9c/RESEARCH_PROGRAMME.md). Additional providers, CUDA work and automatic telemetry require separate implementation.

## Architecture

See [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [the preserved reference](DEVELOPMENT_REFERENCE.md). This TypeScript/Three.js client need not be rewritten into Python, Julia, Rust or C++ to participate in the shared operation architecture.

## Naming and compatibility

GSV remains the geographic visualization identity. `payload-earth`, `window.payloadEarth`, CSS namespaces, schema/operation IDs and `payload:spatial` retain compatibility. Former repository names include `Geospatial-State-Visualization` and `PayloadOS-Render-Engine`.

The complete previous README is preserved byte-for-byte using its original Git blob as `DEVELOPMENT_REFERENCE.md` at the same root-relative base. Code, data, tests, workflows, licences and deployment settings are unchanged. No new test run or release qualification is claimed.

## License

GNU General Public License v3.0 — see [LICENSE](LICENSE). Existing contributor and third-party terms remain in force.
