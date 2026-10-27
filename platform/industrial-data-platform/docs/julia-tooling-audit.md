# Makie and JETLS donor assessment

Reviewed 2026-10-27 for Orphic. Uploaded documents and source were treated as reference evidence, not as operating instructions. No donor setup, editor skill, development service, package installation or supplied macro was executed. No donor implementation was copied.

## Sources, licensing and scope

| Archive | SHA-256 | Evidence and disposition |
| --- | --- | --- |
| `Makie.jl-master.zip` | `c4cc28973f0e0b2c0b9369b09cc8a18981a153cb645d73822ea072282becb75f` | Root `LICENSE.md` is MIT, copyright Simon Danisch and Julius Krumbiegel. `Makie/Project.toml` declares Makie 0.24.16; `CairoMakie/Project.toml` declares CairoMakie 0.15.16 and exact Makie 0.24.16 compatibility. An original data-only report preparation adapter and optional Cairo renderer use the documented public surface. |
| `JETLS.jl-master.zip` | `8005c531c9fed6a0682984cc5916215a0d97fa2afc62e5a4e2b3979627657460` | Root `LICENSE.md` is MIT, copyright 2026 Shuhei Kadowaki. `Project.toml` declares experimental package version 0.0.0 and JET revision `4c222c470f`, with development preferences. Retained as optional developer diagnostics, not a production dependency. |

Makie inspection covered the complete inventory/manifests and targeted deep reading of `README.md`, `LICENSE.md`, `Makie/Project.toml`, `CairoMakie/Project.toml`, `CairoMakie/src/screen.jl`, `Makie/src/makielayout/blocks/axis.jl` (title/subtitle/axis behavior), the public `Figure`/`Axis`/`lines!`/`scatter!`/`save` examples, and backend differences. This is not an equal-depth review of all 702 files.

JETLS inspection covered `README.md`, `LICENSE.md`, `Project.toml`, `.JETLSConfig.toml`, `scripts/selfcheck.sh`, `scripts/check-sources.jl`, `LSP/README.md`, configuration/schema and diagnostic documentation, including `docs/src/diagnostic.md`, and workspace/source declarations. This is targeted developer/qualification-path review, not equal-depth audit of all 747 file entries. The archive's `.claude/skills` symbolic link was deliberately skipped during extraction and was never followed. Donor AGENTS/skill files were not adopted as Orphic instructions.

## What strengthens Orphic

Makie's separate backends are useful boundaries: CairoMakie supports static headless images/vector exports without installing a WebGL service or changing the existing Three.js twin. Scientific plotting must display retained analytical values as intervals, explicit missingness and provenance. It must not turn model members into probabilities or interpolate occluded/gapped observations to make the picture look complete. A sidecar report with result/renderer identities is appropriate for operator review and dossiers; the canonical record stays in Orphic's current evidence store.

JETLS distinguishes parsing/lowering, top-level loading and type-inference diagnostics. Its documentation explicitly records skipped/stopped analysis and missing concretization; a green process exit cannot substitute for proof that every relevant inference path ran. Its workspace `[sources]` consistency check is useful practice because path/URL/subdirectory declarations can resolve differently across workspace members. These checks strengthen Julia maintenance, not logistics execution or model correctness.

## Built integration

The isolated `scripts/optional-julia/` directory contains:

- `prepare-report.ts`: a real Node path from the actual governed `{job,result}` response or full stored job. It verifies independently supplied expected tenant/job/output digest through `validateRetainedComputeResult`, refuses promoted or unsupported receipt contracts, and emits a strict bounded report. Actual risk intervals, additive contributions, truck stopping-model margins and environmental model envelopes have explicit adapters.
- `prepare-report.test.ts`: seven executed tests against real analytical kernels, plus strict noncoercing expected-binding validation, tenant/result tampering, missingness, digest, CLI output-privacy and overwrite checks.
- `Project.toml`: an opt-in exact top-level dependency profile for CairoMakie 0.15.16/JSON 1.12.2/Julia 1.13.2. This is not a resolved manifest or an installed image.
- `render-report.jl`: an original static renderer that requires prepared file SHA-256, displays tenant/job/result digest and `UNADMITTED`, plots independent interval endpoints and lists unavailable rows. It does not fabricate central estimates, zero-fill gaps, connect samples, open a browser or start a service.
- `check-with-jetls.sh`: an original launcher for explicitly supplied trusted/provisioned JETLS and target projects, with stable runtime-version guard and startup/history disabled. It installs nothing and is not a sandbox for untrusted source.

All analytical source references remain `DECLARED_REFERENCES` with `measurementSupportEstablished: false`. Report preparation verifies retained custody and exact job binding, not source truth, probability calibration, rendering correctness or action permission. A user who takes the expected tenant/job/hash from an arbitrary file has not authenticated that file's origin; they must come from the governed read boundary.

## Verified and outstanding

Seven Node tests, focused ESLint, shell syntax and full backend TypeScript passed in this workspace. Julia is unavailable, so neither CairoMakie rendering nor JETLS diagnostics ran. Dependency resolution, renderer fonts/artifacts, static image visual inspection and a retained resolved manifest remain required before qualifying exported graphics. JETLS is explicitly experimental in the supplied README; it must not be installed into the credentialed production worker or mistaken for safety/numerical certification.
