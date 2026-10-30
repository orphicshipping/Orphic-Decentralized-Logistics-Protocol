# Orphic macro system model

> Component clarification, 29 October: the geographic renderer is read-only. The integrated control panel can submit exact compute/review/workflow requests; server-side roles and existing services remain the authority. See [current operating map](CURRENT-STATE.md).

## System purpose

Orphic is a governed evidence, state, computation, and operations platform with
an integrated human-and-agent workbench. It connects what was observed,
claimed, computed, accepted, acted upon, and delivered while keeping each of
those meanings distinct. The real-time twin is a read-authorized projection and
control surface over that platform.

```mermaid
flowchart LR
  subgraph Acquisition[Acquisition plane]
    S[Commercial and operational sources]
    P[Partial and nonlinear observations]
  end

  subgraph Memory[Governed memory]
    E[Immutable evidence and lineage]
    C[Claims and conflicts]
    B[Bitemporal accepted state]
  end

  subgraph Compute[Computation plane]
    K[Versioned method contracts]
    J[Durable jobs, workers, and results]
    Q[Uncertainty and qualification]
  end

  subgraph Operations[Decision and delivery]
    D[Proposed decisions]
    R[Exact-action human review]
    X[Execution and outbox]
    V[Encrypted custody and delivery]
  end

  subgraph Experience[Read and control experience]
    A[Authenticated projection API]
    T[Real-time twin]
    W[Human and agent workbench]
  end

  S --> P --> E --> C --> B
  E --> K
  B --> K
  K --> J --> Q --> D --> R --> X --> V
  B --> A
  Q --> A
  V --> A
  A --> T
  A --> W
  T --> R
  W --> R
  X --> O[Operational outcomes]
  O --> P
```

## Authority boundaries

| Record or surface | Meaning | May become canonical by itself? |
| --- | --- | --- |
| Observation | What a source actually supplied, including gaps and intervals | No |
| Claim | An assertion about an entity, relationship, or state | No |
| Accepted state | A governed bitemporal state admitted under policy | Yes, after admission |
| Projection | A bounded read model derived under a declared contract | No |
| Computation result | Reproducible output with method, inputs, and limits | No |
| Proposed decision | A candidate action tied to evidence and projections | No |
| Reviewed decision | An exact action accepted by an authorized identity | Authorizes only its exact scope |
| Execution record | What a supervised service attempted or completed | Records action; does not rewrite evidence |
| Delivery | A versioned package and its custody/read history | No |
| Twin view state | Camera, filters, layers, selected entity, and time | No |

The twin cannot admit evidence, resolve claims, overwrite accepted state,
approve actions, or execute work. People and agents use the same governed
service interfaces; service identity, role, tenant, purpose, and exact action
determine permission.

## Experience architecture

```mermaid
flowchart TB
  Top[Global bar: identity, authority, provider, command, system links]
  Left[System rail: views, layers, sources, specialist workspaces]
  Center[Spatial twin: globe, networks, flows, anomalies, selections]
  Right[Inspector: state, evidence, uncertainty, deviations, comparisons]
  Bottom[Temporal spine: time range, playback, events, live metrics]

  Top --> Center
  Left --> Center
  Center --> Right
  Bottom --> Center
```

The six existing view presets become primary operational lenses:

- **World** preserves geographic context and the overall network.
- **Freight** emphasizes routes, nodes, modes, and capacity movement.
- **Trade** emphasizes cross-border and corridor flows.
- **Commodities** emphasizes commodity-linked flow and exposure.
- **Network** emphasizes connectivity, dependencies, and bottlenecks.
- **Exceptions** emphasizes disruptions, congestion, and anomalous state.

The shell retains all existing visualization and control capabilities: 21 layer
toggles, route and entity inspection, flow mode, temporal playback, event
markers, current/historical/forecast state, route comparison, deviation and
uncertainty views, provenance, command execution, structured tools, Follow the
Load, the scene workspace, and industrial review.

## Data and feedback loop

1. Sources emit complete or partial observations with origin, interval,
   coverage, quality, and rights metadata.
2. Admission preserves source material, conflicts, and bitemporal meaning.
3. Versioned contracts accept or reject inputs explicitly, then produce
   reproducible nonlinear or linear results with uncertainty and lineage.
4. Candidate actions reference exact evidence, state, result, tenant, and
   purpose.
5. Authorized reviewers approve an exact action. Workers execute it under a
   service identity and durable lease.
6. Results and delivery events are retained with custody and audit history.
7. The twin receives only a bounded, digest-verified read projection.
8. Real outcomes return as new observations; history is appended rather than
   overwritten.

## Scale and reliability plane

```mermaid
flowchart LR
  I[Idempotent intake] --> O[Object storage]
  I --> DB[PostgreSQL state and indexes]
  DB --> Out[Transactional outbox]
  Out --> W[Supervised workers]
  W --> R[Immutable results]
  R --> Cache[Bounded read projections]
  Cache --> Twin[CDN / edge / twin]

  Obs[Metrics, logs, traces, audit] -. observes .-> I
  Obs -. observes .-> W
  Obs -. observes .-> Twin
  Backup[Backups, retention, restore tests] -. protects .-> DB
  Backup -. protects .-> O
```

Horizontal scale belongs at stateless APIs, worker pools, and cached projection
delivery. PostgreSQL owns transactional state and indexes; object storage owns
retained payloads and packages. Bounded requests, deterministic identifiers,
idempotency, durable leases, outbox delivery, immutable images, and explicit
resource limits prevent load from weakening evidence semantics.

## Current implementation boundary

The repository now mounts the industrial platform beneath the real-time twin,
adds a tenant-bound and digest-verified projection boundary, retains projections
in encrypted object storage, audits reads, and provides a containerized
same-origin twin service. The twin can also run against an explicit synthetic
provider for development and demonstrations.

Commercial production still depends on external qualification: provisioned
production identity and secrets, deployed PostgreSQL and object storage,
documented source rights, restore evidence, monitored workload benchmarks,
security review, incident and support ownership, and a shadow-pilot acceptance
decision. These gates describe production evidence that code alone cannot
create; they do not expand the twin's authority.
