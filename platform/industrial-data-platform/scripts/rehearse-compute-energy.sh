#!/usr/bin/env bash
set -euo pipefail
platform_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
compute_root="$platform_root/rust/compute-energy"
cd "$compute_root"
cargo test --workspace --locked
cargo build --release --locked
compute_target="$(cargo metadata --no-deps --format-version 1 | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')"
cd "$platform_root"
ORPHIC_COMPUTE_ENERGY_BIN="$compute_target/release/orphic-compute-energy" node --import tsx --test tests/compute-energy.test.ts
if [[ "${ORPHIC_QUALIFY_CUDA:-0}" == 1 ]]; then
  cd "$compute_root"
  cargo test --locked --test pipeline -- --ignored
fi
