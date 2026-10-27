# Orphic native compute and energy layer

An opt-in Rust library and bounded process adapter for SI coordinate/inertial batches.
It reuses the actual Notations serialization and commitment crates from
[`b40abcc2160de5c91d98dd6eeb2ffd0615426fa1`](https://github.com/orphicsystems/Notations-Compute-Runtime/commit/b40abcc2160de5c91d98dd6eeb2ffd0615426fa1).
Execution needs no donor service or plugin. CUDA and NVML are loaded from the local
NVIDIA driver; CPU execution builds and runs without NVIDIA software.

The existing application catalog, workbench, API allowlist, runtime startup and
deployment images are unchanged. The exported specifications and handler provide
an explicit integration seam while the main control-panel work continues.

## Implemented operations

Each row contains nine FP64 values:

```text
[position_x, position_y, position_z, velocity_x, velocity_y, velocity_z,
 acceleration_x, acceleration_y, acceleration_z]
```

Positions use metres, velocity metres/second and acceleration metres/second².
All components share one declared Cartesian frame.

| Stage | Behavior | Domain use |
|---|---|---|
| `affine3` | Applies a declared 3×3 matrix to all vectors and translation to positions only | Calibrated sensor/world transforms; existing ECEF-to-local-ENU matrices; world-scene geometry |
| `inertial-step3` | `a = measured - bias + gravity`; `p' = p + v*dt + 0.5*dt²*a`; `v' = v + dt*a` | Constant-acceleration replay or propagation in the declared world frame |

Frame chains are checked before execution. Every stage is available through the
CPU reference and the CUDA Driver API. The CUDA pipeline uploads sample data once,
runs every stage against the same allocation and downloads sample data once.
Its transfer counters include the 96-byte parameter upload for each stage.
No caller-supplied kernel, PTX, library name, path or external URL is accepted.

The acceleration columns remain sensor inputs after an inertial step; gravity and
bias are reapplied from that stage's declared model on each subsequent step.
Body-to-world calibration must be supplied before propagation. This does not
implement attitude estimation, strapdown navigation, timestamp alignment, general
CRS projection, learned world-model inference, collision avoidance or actuation.
Existing calibrated data preparation and admission services retain those roles.

## Resource and energy behavior

Hard input bounds are 32,768 rows, 64 stages, 2,097,152 sample-stages, an 8 MiB
request and up to 8 MiB of explicit CUDA data/parameter allocations. Callers can
tighten these limits. Driver/context/JIT memory is outside the explicit allocation
counter and needs deployment-level GPU capacity limits.

Elapsed limits are checked between CPU stages, after synchronized GPU stages and
after download. The existing worker cancels the process at its separate timeout;
its process boundary terminates descendants and strips service credentials. Local
process execution does not itself create a network namespace or reserve a GPU.

NVML is bound to the CUDA device's PCI identity, which avoids assuming that NVML
and CUDA ordinals are interchangeable. Its total-energy counter measures the
**whole device during an interval**, including other processes. Receipts report
`energyExclusive: false`. The interval begins after context/module creation and
allocation and covers data transfers and kernels. It excludes driver startup and
does not measure CPU, host memory, cooling or whole-system energy.

When a total-energy counter is unsupported, the measurement is `null`. A requested
measured energy ceiling refuses execution if no counter is available and refuses
the result if the counter resets, disappears or exceeds the ceiling. The ceiling
is checked after each synchronized stage and after download: it can overshoot by
one stage or transfer. It is not a hardware power cap, a per-tenant joule charge,
or a promise of strict preemption. The layer changes no GPU clocks or power settings.

`backend: "cuda"` always requires CUDA. It never falls back to CPU. Device name,
PCI identity, driver version, launches, transfer bytes, elapsed time and available
energy are returned with the result. No speedup or energy saving is asserted
without hardware benchmarks.

## Build and verify

From `platform/industrial-data-platform`, with Node dependencies installed:

```bash
bash scripts/rehearse-compute-energy.sh
```

This builds with the pinned Rust 1.90.0 toolchain and lockfile, runs upstream
commitment tests and native pipeline tests, then executes the real compiled
binary through the existing queue/worker and retained-result contracts.
The integration rehearsal uses an in-memory queue and retention port; it does
not claim PostgreSQL/S3, authenticated HTTP or deployed-container verification.

For the example CLI:

```bash
cd rust/compute-energy
cargo build --release --locked
target/release/orphic-compute-energy < examples/pipeline.json
```

The example is explicitly synthetic; its placeholder source digest is a native
wire-format example, not accepted retained evidence. For an NVIDIA Linux host with
compute capability 6.0 or later, a supported driver and an NVML total-energy counter:

```bash
ORPHIC_QUALIFY_CUDA=1 bash scripts/rehearse-compute-energy.sh
```

The hardware gate explicitly runs the otherwise ignored CPU/CUDA parity and real
NVML energy tests. It fails if the GPU or required counter is missing. CPU success
and PTX assembly do not satisfy this hardware gate.

## Plug into Rust data systems

Add a Cargo path dependency on this crate and call the typed entrypoint:

```rust,ignore
let receipt = orphic_compute_energy::execute(request)?;
```

It accepts owned typed batches without a subprocess or JSON parse. The CLI accepts
the same request contract on bounded stdin. Request/program/input/output
commitments use the vendored Notations format; occurrence identity remains separate.
Canonical numerical sample identity is FP64 little-endian in row order. CUDA uses
explicit FP64 multiply/add order; hardware parity is checked with a declared
relative/absolute tolerance, rather than assumed bitwise across all devices.

## Plug into Orphic workers

`src/pilot/compute-energy.ts` exports `computeEnergySpec`,
`computeEnergyProgramDigest` and `createComputeEnergyHandler`. Register the CPU or
CUDA specification in an existing `TransformationRegistry`, then register its
handler on an existing `ComputeWorker`. Provide the existing tenant-scoped object
store as `loadRetainedJson` and the existing governed result-retention path as
`retainOutput`. No additional ledger, source authority or budget database is created.

The handler requires an absolute, SHA-256-pinned executable and a matching source
program digest. Its payload is:

```text
{
  request: <the native request>,
  requestEvidence: <existing RetainedObservationReference>,
  sourceEvidence: <one existing reference per request.sources entry>
}
```

The job input digest covers that entire payload. Sources must match the job's
observation lineage and retained tenant-bound content. The numerical request
requires its own immutable claim produced by the existing
`createOperationsRequestObservation`/`createRetainedObservationEnvelope` helpers.
Changing a submitted value while retaining its source references fails before
execution. Reference presence does not prove the values were physically measured.

The process receives the numerical request without lease tokens, DB credentials
or storage credentials. The supervisor checks request/program/input/output
commitments, source bindings, frames, backend identity, transfer counters, energy
scope and authority fields. Completion requires the existing retained-result
envelope digest. Outputs remain `UNADMITTED` and `executionAuthorized: false`.

## Qualification still required

- Run the explicit CUDA parity and NVML tests on the intended NVIDIA hardware.
- Benchmark representative inertial/GIS/scene batches against CPU, including
  transfers, FP64 throughput, concurrency and device-wide energy interference.
- Bind this opt-in worker into the shared catalog/installer/API and existing
  credential-free executor deployment after its hardware qualification; issue
  an immutable image with the runtime/driver/device admission evidence.
- Apply existing admission/review gates and calibrate real sensor/frame inputs.

Vendored source paths and exact Git blob identities are recorded in
`vendor/notations/PROVENANCE.json`; tests check all six files. The upstream root
LICENSE is Apache-2.0, while its Cargo workspace declares MIT. Both upstream
declarations are preserved and the discrepancy is recorded, without asserting a
broader license grant. Only the serialization and commitment crates are reused;
the CUDA, inertial and energy code is new Orphic implementation. No upstream proof
backend, trained model or general scientific-runtime parity is claimed.
