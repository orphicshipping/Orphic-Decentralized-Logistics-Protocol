# Next-gen interaction study

## Review record

This study covers the user-supplied `next-gen-main.zip` and the public
`yz4git/next-gen` repository. The archive contains 138 files and has SHA-256
`6dba69dca13424c71ef7b104fea2622e73317329653d3deee94b738f919cdc9c`.
Its extracted tree is byte-for-byte equivalent to repository commit
`20f5831c4dbaabc8782766d0c36f505d899336e0` when `.git` is excluded. The
reference is MIT licensed.

The review covered the complete file inventory and deeply examined the
application composition, renderer, interaction controls, adaptive streaming,
loading and demo behavior, privacy controls, tests, styling, and the supplied
world preview. This is a design and behavior reference. It is not an authority
or data-source dependency of the Orphic system.

## Interaction model worth retaining

The reference organizes a complex globe around a stable spatial frame:

1. A narrow top bar identifies the product, current state, and global actions.
2. A persistent left panel exposes the current world or scenario, with sections
   that progressively reveal detailed controls.
3. A compact mode switch changes the interaction lens without navigating away
   from the globe.
4. The viewport stays dominant and reports loading, quality, and failures in
   place.
5. Live measures remain visible at the bottom edge.
6. The panel collapses on smaller screens while core navigation remains
   reachable by keyboard and touch.

That arrangement is suitable for the Orphic twin because operators can keep a
stable geographic context while moving between network, evidence, exception,
and decision views.

## Adaptation decisions

| Reference behavior | Decision | Orphic implementation rule |
| --- | --- | --- |
| Persistent world/settings panel | Adopt | Use a system rail for views, layers, sources, and system surfaces. |
| Top-level interaction modes | Adapt | Modes are operational lenses: World, Freight, Trade, Commodities, Network, and Exceptions. |
| Progressive disclosure | Adopt | Keep common controls visible and reveal detailed layer and provenance controls on demand. |
| Viewport-first layout | Adopt | Keep the globe as the main work surface; overlays must remain bounded and collapsible. |
| Visible loading stages | Adopt | Report real provider, topology, projection, and instrument stages. |
| Bottom live metrics | Adopt | Preserve time, frame, entity, route, particle, and authority status. |
| Adaptive rendering budgets | Adopt in phases | Add measured quality tiers and layer budgets after the shell is stable. |
| Keyboard and touch controls | Adopt | Maintain command access, visible focus, labeled controls, and responsive hit areas. |
| Direct browser calls to public providers | Reject | Data reaches the twin only through a tenant-bound governed projection endpoint. |
| Coordinates or sensitive state in share URLs | Reject by default | Sharing requires an explicit, tenant-safe view contract and must not leak operational state. |
| Unrestricted local export | Reject for governed material | Retained packages must use delivery grants, audit, and correction tracking. |
| Generated world as source truth | Reject | Generated visuals are presentation state and cannot become evidence or accepted state. |
| Navigation state as operational state | Reject | Camera and view state never alter canonical records or executable decisions. |

## Capability preservation matrix

| Existing capability | Present surface | Integrated shell location |
| --- | --- | --- |
| Six operational presets | Command-bar tabs | Primary view switch; command-bar access remains. |
| 21 layer controls in five groups | Left layer panel | System rail, Layers section; identifiers and behavior remain unchanged. |
| Entity search and commands | Command bar | Global command control in the top bar. |
| Route, facility, flow, and country inspection | Right information panel | Inspector; no loss of provenance, uncertainty, deviation, or comparison detail. |
| Timeline, playback, speed, scrub, and events | Bottom timeline | Persistent temporal spine. |
| FPS, altitude, nodes, routes, and particles | Bottom status bar | Live operating metrics strip. |
| Flow-mode toggle | Command bar | Global view control and command surface. |
| Follow the Load | Command bar and command API | Guided workflow action. |
| Structured agent tools | `toolSurface.ts` | Remain API-level capabilities independent of layout. |
| Scene workspace | `scene.html` | Linked specialist workspace in the system rail. |
| Industrial source review | `industrial.html` | Linked governed review workspace in the system rail. |
| Platform workbench | Mounted platform application | Linked state/evidence/operations surface; it remains authoritative for writes. |

## Quality, accessibility, and privacy findings

The reference has useful responsive behavior, touch-aware interactions, loading
cards, and explicit privacy choices. The Orphic implementation must add stronger
semantic labeling, focus states, reduced-motion behavior, and contrast checks as
the shell evolves. Quality controls must expose their effect instead of silently
dropping data or changing evidence semantics.

Rendering optimizations may change tessellation, label density, particles, and
update frequency. They may not change the selected projection, temporal state,
provenance, uncertainty, or authority label. A visually simplified scene must
remain the same governed view.

The twin must not call arbitrary data providers from the browser. Its projection
endpoint is same-origin, authenticated, tenant scoped, purpose bound, digest
checked, size bounded, audited, and read-only. Local preferences may store
presentation choices; operational identifiers and sensitive positions require an
explicit sharing contract.

## Delivery sequence

1. Introduce the system shell and operational mode navigation without removing
   any current controls or data views.
2. Consolidate duplicate controls into progressive sections while preserving
   their stable API and keyboard access.
3. Add measured adaptive rendering tiers with explicit quality state and
   deterministic bounds.
4. Add a governed, tenant-safe view-sharing contract and delivery workflow.
5. Validate keyboard, touch, reduced motion, screen-reader labels, responsive
   layout, rendering budgets, and projection integrity in CI.
