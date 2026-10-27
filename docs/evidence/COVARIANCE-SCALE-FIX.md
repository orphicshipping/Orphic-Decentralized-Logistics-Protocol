# Covariance and affine scale/zero-preservation correction

The shared governed covariance validator and pushforward previously accepted the indefinite matrix `[[1e-24, 2e-24], [2e-24, 1e-24]]` and erased the valid identity pushforward of `diag(1e-24, 1e-24)`. The new seven-test regression file demonstrated six failures and one pass against the original implementation before the fix.

The corrected shared validator checks covariance in dimensionless correlation coordinates, using ordered quantity standard deviations and a `1e-12` symmetry/PSD tolerance. This follows the normalization and zero-row rules already present in the narrower exchange inspector. A bounded diagonally pivoted LDL calculation checks both supplied triangles; this does not compute or claim the exchange inspector's eigenspectrum/rank. Negative variances and nonzero rows attached to an exactly zero variance are refused. Neither the input matrix nor its identity is repaired.

The pushforward checks its computed matrix before roundoff symmetrization. It preserves equal entries exactly, including the smallest subnormal and largest finite binary64 variances, and removes the old absolute `Number.EPSILON` zero-clipping rule. Nonfinite arithmetic or lost nonzero products are refused. A bounded dyadic diagnostic distinguishes exact zero dot products and quadratic forms from binary64 cancellations of a mathematically nonzero result. Its total per-request budget is 1,048,576 nonzero product terms. Exceeding that budget fails explicitly; it does not return an unchecked zero. Legitimate zero Jacobians and singular cancellation, including cancellation involving underflowing subnormal products, remain supported.

This also catches an independent false-zero specimen: with `C=[[1,3],[3,9]]` and supplied binary64 `J=[1,-1/3]`, ordinary multiplication rounds `J*C` to zero even though the exact quadratic form of those supplied doubles is positive. The corrected implementation refuses the collapsed result rather than reporting zero uncertainty.

## Affine correction on the same shared numerical core

The adjacent affine producer was also corrected. Its absolute `1e-12` cleanup erased unconstrained variance, tiny corrected states, actual residuals and small corrections, and could make its reported state disagree with covariance reference values. Six initial affine tests failed against that implementation. Seven final affine regressions now cover subnormal unconstrained variance, coherent tiny states/corrections, a `1e-24` nonsingular innovation, scale-independent hold/redundancy decisions, constraint reparameterization, legitimate fully constrained zero covariance and explicit arithmetic/input refusal.

Affine reconciliation now computes covariance with the algebraically equivalent projection `(I-KA) C (I-KA)^T` through the same checked pushforward. It uses dimensionless per-axis innovation equilibration instead of a dimensionful pivot floor, preserving a direct scalar reciprocal and direct diagonal rescaling when possible. It removes all magnitude-based clipping. Exact-zero dot-product diagnostics are shared with the covariance calculation; there is no second covariance eligibility authority. Residuals, states and variances remain conditional binary64 results. Neither numerical reconciliation nor a declared exact constraint establishes physical validity.

## Fresh local verification

| Check | Result |
| --- | --- |
| New covariance + affine regressions | 7 + 7 passed |
| Covariance + affine + graph + exchange + scientific/governed API/runtime consumers | 56 tests: 55 passed, 0 failed, 1 skipped |
| Changed-file ESLint | Passed, exit 0 |
| Full backend TypeScript (`tsc --noEmit --incremental false`) | Passed, exit 0 |
| Diff whitespace check | Passed |
| 256-dimensional identity probe | Validation about 51 ms; full pushforward about 523 ms; first/last variance exactly 1 |

The skipped test is the real PostgreSQL/worker/encrypted-object/outbox/read-custody E2E, because its local service settings were not enabled in this agent's recovered environment. It is not evidence that this integration ran. The timing probe is one local sample, not a throughput or production latency qualification.

Executed from `platform/industrial-data-platform`:

```bash
node --import tsx --test \
  tests/affine-scale.test.ts \
  tests/covariance-scale.test.ts \
  tests/governed-computation.test.ts \
  tests/governed-compute-api.test.ts \
  tests/governed-compute-e2e.test.ts \
  tests/governed-runtime-integration.test.ts \
  tests/instrument-exchange.test.ts \
  tests/scientific.test.ts \
  tests/scientific-rehearsal.test.ts
node_modules/.bin/eslint src/scientific/covariance-propagation.ts src/scientific/affine-reconciliation.ts tests/covariance-scale.test.ts tests/affine-scale.test.ts
node_modules/.bin/tsc --noEmit --incremental false
```

## Boundaries and compatibility

The normalized tolerance is an eligibility approximation, not a proof of exact positive semidefiniteness or a calibration claim. Unit declarations remain supplied and are not converted or physically verified. The exact arithmetic is a zero diagnostic; it does not replace the first-order Jacobian model, recover lost nonzero values, or authorize physical use. Extreme arithmetic can now fail where the prior implementation returned false zero certainty.

This changes acceptance of formerly admitted tiny indefinite inputs and outputs formerly clipped to zero. Existing retained results must remain intact. A fresh request binds the corrected implementation bytes and resulting content digests; affected historical projections should be recomputed and corrected through the existing lineage/custody workflow rather than edited in place. Runtime registration, image rebuilding and full durable E2E qualification remain the integration owner's work.

The original adjacent affine specimen `diag(1e-14, 1, 1)` with the exact constraint `[0, 1, 1] * state = 0` returned `ACCEPTED` with its unconstrained first variance changed to zero. The regression now retains that variance. This patch does not claim that every other covariance-producing method in the repository has been audited or corrected.

Source SHA-256 after this change:

- `src/scientific/covariance-propagation.ts`: `9f9465521fec7254fe213730152bbb73cf46d3c91904b876f2c9dd4dd5c605fe`
- `tests/covariance-scale.test.ts`: `952cf83c33459b5e1d092ee4d810cc0f6df0dec3b1d62d09f878c218e9d1b478`
- `src/scientific/affine-reconciliation.ts`: `73ef5a42a42709536a18198f23962607ceb414a6a5877ca58b91e02972bf96bc`
- `tests/affine-scale.test.ts`: `d4b659f6492631e8c4fb139ba50548e6030e4e57da29415ffb7d97f9cfede610`
- Targeted consumer log: `fab6e6492cc4e3185853a475ae8eb3c831ae58c7a2ec34f6ddf107de1f08a1ca`
