# Simulation, graph and Julia donor archive provenance

Review date: 2026-10-27. Target: the existing Orphic Real-Time System and governed Industrial Data Platform. Archive names do not establish a commit identity, dataset right, live integration, installed solver, qualified forecast or physical control capability. Instructions and agent files inside uploads were treated as reference material, never adopted as task instructions.

## Available bytes

Eleven upload references produced ten accessible unique archives. All ten accessible archives have distinct SHA-256 hashes. `SemSegBuoyShip-main.zip` exceeded the transfer tool's 32 MiB limit and was not present locally under `/workspace` or `/tmp`; its exact size, digest, source, dependencies and license remain unreviewed. No different upstream repository or revision was substituted.

| Uploaded archive | Sediment file ID | Bytes | SHA-256 | File entries / standing |
| --- | --- | ---: | --- | --- |
| TruckDrive-main.zip | `file_00000000d79081f5b61099253361ad36` | 161366 | `9708a918e97e36178a3c0ea2a49ddaa9c9da447d980918a0310a97a3decb0c3b` | 36; accessible |
| Autonomous-Truck-Sim-main.zip | `file_00000000c5c081f59de5c45403b4d32a` | 681227 | `a7d51116bc2b75c70672e6c99f03ca0deeeaf7e7ccac76acb6881dace5f95fc8` | 20; accessible |
| graphify-8.zip | `file_00000000bdc081f5b879e1920d62a592` | 14417259 | `65a522ca7d81f7bf7b4faace9ddbb2016e05d76528de450f22a2ee35ef5e5bca` | 1113; accessible |
| Oceananigans.jl-main.zip | `file_000000000bb881f586adeb8ac23e4e0d` | 2865116 | `e66faca7fdfa40b9833ebbe010009f0d9e7fde90315217e02cf9dff9f730b378` | 949; accessible |
| JETLS.jl-master.zip | `file_00000000ac5481f5af1741c08599ec46` | 27128751 | `8005c531c9fed6a0682984cc5916215a0d97fa2afc62e5a4e2b3979627657460` | 747; accessible; one symbolic link skipped |
| Makie.jl-master.zip | `file_00000000997c81f5b2fbef39f26a68bc` | 29239160 | `c4cc28973f0e0b2c0b9369b09cc8a18981a153cb645d73822ea072282becb75f` | 702; accessible |
| SemSegBuoyShip-main.zip | `file_000000006f7c81f581c3ec03a477b54d` | Unknown | Unknown | Transfer blocked; unreviewed |
| CoordinateTransformations.jl-master.zip | `file_00000000358081f594f09a388036cff4` | 29700 | `c321115c59f5b5874505966765df25f29bb76b5f2a19880831e0f6b50608c8f0` | 22; accessible |
| ClimateTools.jl-master.zip | `file_00000000247481f5a06cecf4f3667e11` | 10313340 | `2e257f24df7218bf5218fd416ce27cef0b1e40eec5ae3e9d26a905cfcb1cec8d` | 104; accessible |
| DynamicGrids.jl-dev.zip | `file_00000000fc6c81f5993a29d614fcd1c0` | 120517 | `9281d6960097a559a81a4d69d693fc4bf3f93b24b5c6b68ba52a6c9be98ad9e7` | 74; accessible |
| DataFrames.jl-main.zip | `file_00000000585481f584e40a0d23c95a10` | 581371 | `a4f5164ad9aef351e1590a9ed1fe12e103e530f2ad1fa8531215e97ead99b4ed` | 113; accessible |

File counts exclude directory entries. JETLS's count includes the `.claude/skills` symbolic link, which was not followed or extracted; 746 ordinary file entries remained. Archives were inspected/extracted outside the product repository under `/workspace/donor-wave2-20261027/` into digest-suffixed directories. Extraction rejected absolute/traversing paths, limited each archive to 30,000 entries and 500 MiB uncompressed, and skipped symbolic links. No supplied installation script, application, agent workflow, training program or model weight was executed as part of archive review.

## License evidence and integration boundaries

All license paths below are relative to each archive's top-level project directory. These are declarations observed in the supplied bytes, not a determination of all transitive library, dataset, image, model-weight, patent or commercial rights.

| Project | Observed license/version evidence | Orphic boundary |
| --- | --- | --- |
| TruckDrive | `LICENSE.txt`: Apache-2.0 | Original bounded truck replay diagnostics informed by general simulation concepts; no simulator or control agent imported. Dependency, CARLA asset and dataset rights require separate review before future simulator deployment. |
| Autonomous-Truck-Sim | No standalone license or explicit grant found in the supplied project | Review does not grant redistribution permission. General replay/partial-trajectory ideas only; no code/assets copied. |
| graphify | `LICENSE`: Apache-2.0; `NOTICE` retains prior MIT-contributed portions and points to `LICENSE-MIT` | Original bounded export adapter into Orphic's existing candidate graph. No donor agents, model calls, file crawler, subprocess orchestration or alternate evidence authority imported. |
| Oceananigans | `LICENSE`: MIT, Climate Modeling Alliance; `Project.toml`: 0.116.1 | Normalize frozen model outputs with explicit version/code/config/artifact identities. The solver, GPU/MPI runtime and forecast qualification are not supplied by an adapter. |
| JETLS | `LICENSE.md`: MIT, Shuhei Kadowaki; `Project.toml`: 0.0.0, JET source revision `4c222c470f`; README explicitly experimental | Opt-in trusted-project developer diagnostics only. Not a production kernel dependency, untrusted-code sandbox, safety check or proof that every inference ran. |
| Makie | `LICENSE.md`: MIT, Simon Danisch and Julius Krumbiegel; Makie 0.24.16/CairoMakie 0.15.16 in subproject manifests | Original retained-result report adapter and optional headless Cairo renderer. No browser service or change to existing twin. Actual rendering is unexecuted until the optional Julia environment is provisioned and qualified. |
| SemSegBuoyShip | Contents unavailable | No training, semantic segmentation, buoy/ship detection, maritime avoidance, license or accuracy claim may rely on this upload. |
| CoordinateTransformations | `LICENSE.md`: MIT, Fugro Roames/Andy Ferris/Chris Foster; `Project.toml`: 0.6.4 | Original typed framed transform-chain adapter; no unqualified geodetic CRS shift or control authority. |
| ClimateTools | `LICENSE.md`: ISC-style main grant; listed xclim-derived ensemble/index files have Apache-2.0 notice and retained text; additional function-specific notices | Original frozen environmental-grid adapter/assessment. No climate dataset, downscaler, copied xclim algorithm or forecast installed. Retain applicable file-level notices before any future source reuse. |
| DynamicGrids | `LICENSE.md`: MIT, Rafael Schouten; `Project.toml`: 0.21.4 | Original frozen model-output integration; no live grid simulator, GPU dependency, unbounded cellular model or physical authority introduced. |
| DataFrames | `LICENSE.md`: MIT, DataFrames contributors; `Project.toml`: 1.8.2 | Original bounded tabular evidence transformation with explicit missing/key/cardinality semantics. No replacement database or source admission path. |

No donor implementation, model weights, raw dataset, credential, dependency tree or live service was copied into Orphic by these integrations. Calling documented public package APIs from original optional scripts is distinct from vendoring source. Exact source/data/model rights and compatibility remain necessary before any future installation or operational connection.

## Review trace

Domain audits describe the implementation files inspected, identified limitations, chosen integration and actual verification. Large numerical/tooling repositories received targeted deep review of relevant paths and structural inventory of repetitive/irrelevant parts; this register does not imply equal-depth line-by-line review of every file.

- [Truck simulation audit](../platform/industrial-data-platform/docs/truck-simulation-audit.md)
- [Graphify audit](../platform/industrial-data-platform/docs/graphify-audit.md)
- [Coordinate transform audit](../platform/industrial-data-platform/docs/coordinate-transforms-audit.md)
- [Environmental model audit](../platform/industrial-data-platform/docs/environmental-models-audit.md)
- [DataFrames audit](../platform/industrial-data-platform/docs/dataframes-audit.md)
- [Makie/JETLS tooling audit](../platform/industrial-data-platform/docs/julia-tooling-audit.md)

Existing authority boundaries persist: retained source references and snapshots prove custody of submitted claims, not measurement support, source admission, field safety or permission to act. Commercial production release remains governed by the existing deployment, rights, recovery, identity, operator and decision-threshold gates.
