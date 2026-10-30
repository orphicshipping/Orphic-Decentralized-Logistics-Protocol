# Experimental native compute and energy prototype

This preserves the native `rust/compute-energy` crate and its `src/pilot/compute-energy.ts` adapter. It remains **opt-in, UNADMITTED and unregistered**: neither CPU nor CUDA is included in the shared application catalog (97 methods at the original checkpoint), API installer or deployed workers. No database, storage or execution authority was added.

The prototype applies bounded batches of declared affine-coordinate and inertial steps. Its existing adapter checks exact retained tenant/source/request bindings, a pinned local executable, program and numerical commitments, bounded subprocess output and retained-result custody. The CPU rehearsal uses the existing reference queue and worker with an in-memory retention port. It does not establish PostgreSQL/S3/HTTP integration for this prototype, scientific measurement validity or operational authority.

## Corrections verified on 2026-10-27

The original native output could contain IEEE negative zero. Rust committed its signed FP64 bytes, while the existing canonical JSON object store encoded the same number as positive zero. A valid retained receipt could therefore fail its own output-digest check after reopening. The regression used an affine row `[-1,0,0]` and velocity `[0,-1,-1]`; ordinary IEEE arithmetic produces negative zero in the first resulting velocity component.

Final exact zeros are now normalized before native output commitment and serialization. Both Rust and TypeScript sample commitments use the same JSON-compatible zero convention. Nonzero values, including the smallest positive FP64 subnormal, are preserved. Intermediate arithmetic is unchanged. The adapter refuses noncanonical negative-zero output before retention.

The program commitment now includes both vendored Cargo manifests as well as the existing source, root manifest, lockfile and declared toolchain inputs. The Rust and TypeScript commitment lists have matching order. Changing either dependency manifest changes the program identity.

The added Node regressions failed before correction for the actual missing-manifest identity and reopened-receipt digest errors. Two added Rust regressions also failed before correction for negative-zero output and unequal zero-sign commitments.

## Fresh verification

| Check | Result |
| --- | --- |
| Rust workspace tests | 22 passed, zero failures |
| CUDA hardware tests | Two explicitly ignored; one default CUDA-request test explicitly filtered |
| Node adapter tests with actual compiled CPU binary | 11 passed, zero failures or skips |
| Backend TypeScript | Passed with `--noEmit --incremental false` |
| Adapter/test ESLint | Passed |
| Vendored source provenance | All six Git blob hashes match pinned upstream revision |

No CUDA branch was executed in these fresh checks. No GPU accuracy, device energy measurement, speedup or energy-saving result is claimed. CPU energy remains unavailable, and an actual measured-energy ceiling is refused for CPU execution.

The compiler used for this correction was **rustc 1.99.1 / cargo 1.99.1**, with a debug-profile executable. The crate declares a Rust 1.90 minimum and a `rust-toolchain.toml` pin of 1.90.0; that declared compiler was not requalified by this correction. The Node runner was **24.19.0**. The earlier `rust/compute-energy/QUALIFICATION-2026-10-27.json` describes its own historical source hashes, compiler, binary and PTX-assembly checks; it does not qualify the corrected source tree.

From `platform/industrial-data-platform`, the fresh checks used:

```bash
. ../../.tools/activate-native.sh
CARGO_TARGET_DIR=/tmp/orphic-energy-target cargo test --locked --workspace \
  --manifest-path rust/compute-energy/Cargo.toml \
  -- --skip cuda_request_never_silently_falls_back_to_cpu
CARGO_TARGET_DIR=/tmp/orphic-energy-target cargo build --locked \
  --manifest-path rust/compute-energy/Cargo.toml
ORPHIC_COMPUTE_ENERGY_BIN=/tmp/orphic-energy-target/debug/orphic-compute-energy \
  node --import tsx --test tests/compute-energy.test.ts
```

The binary is a generated local artifact, not a committed or deployed image. Its SHA-256 was `d1b7cd0898dcc82670c4996b883182f82359447dd2129a2e75341a42442954b6`; its compiled program commitment was `7acf87fa0321fa7267d4c5cb5399fada00c35762c6188e588e1f4ef13e2ce9c1`.

## Corrected source hashes

Paths below are relative to the industrial backend.

| File | SHA-256 |
| --- | --- |
| `src/pilot/compute-energy.ts` | `2055e1744ca4dcf148c28968f7bf92ce3c603dd5e133ba2567abbc4daa7472bb` |
| `tests/compute-energy.test.ts` | `9c19cc36faa65f24832134cd5339711ce3fbea2d769c81ccebd2b99b7942a1c0` |
| `rust/compute-energy/src/lib.rs` | `95622b2ad14f9c78d4717c46c6b6d94f0b82cc0a5dacdea56435020f4d4fe51d` |
| `rust/compute-energy/tests/pipeline.rs` | `a86388e9d4d3ceab1014d9583a7bb2b448d9c7acbcf4ef31d63b05e0a8a8f6ef` |
| `rust/compute-energy/Cargo.toml` | `a2ca09d10874267095792f490ff68aff24877dce339917c42539218be33e02a2` |
| `rust/compute-energy/Cargo.lock` | `973cf03a27ad22170299b0f874d69165c15fea7eb665ad9c7dec6bb8969fcaa2` |
| `rust/compute-energy/vendor/notations/execution-commitment/Cargo.toml` | `25489a1e260c8b81ef176caba1c61029d1bd69743daa47566eab3d738498fd7a` |
| `rust/compute-energy/vendor/notations/execution-serialization/Cargo.toml` | `d886d11831fce5eb1c6ea53f2f3b768734d01832361b4daca628c01cf02f0d25` |

The pinned reused serialization/commitment sources are recorded in `vendor/notations/PROVENANCE.json` at revision `b40abcc2160de5c91d98dd6eeb2ffd0615426fa1`. The upstream Apache-2.0 root license and MIT Cargo-workspace declaration disagree; both original declarations are preserved. No broader licensing conclusion is asserted.

Before activation, this prototype still needs its intended compiler/runtime and immutable image qualification, actual governed PostgreSQL/object/HTTP flow, resource/load/fault checks and explicit catalog/API admission. CUDA additionally needs the intended physical device, driver, FP64 parity and NVML-counter qualification. Successful local CPU tests supply none of those missing results.
