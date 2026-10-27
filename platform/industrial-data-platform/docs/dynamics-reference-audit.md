# Built-in dynamics and curvature references

Reviewed 2026-10-27. `src/scientific/dynamics-reference.ts` implements two original bounded TypeScript kernels in the existing governed computation path. Neither kernel starts a native donor, Julia, Python, a plugin, an acquisition process or a hardware controller. They preserve the distinction between declared mathematical output, retained evidence, independent verification and operational permission.

## Pinned sources and method ownership

The Control Protocol tree reviewed is [861e29fa8f78e3f953991ca7f5f62790a3088df7](https://github.com/orphicsystems/Notations-Control-Protocol/tree/861e29fa8f78e3f953991ca7f5f62790a3088df7), licensed AGPL-3.0 at the pin. Reviewed paths are `src/ciw/adapters/oscillator.py`, `src/ciw/adapters/oscillator_records.py`, `src/ciw/simulation.py`, `src/ciw/simulation_reference.py`, `src/ciw/geodesic_reference.py`, `docs/GEODESIC_REFERENCES.md`, and `docs/INTERACTIVE_SIMULATION.md`. Source inspection is not execution or qualification of the donor's Python, Julia, native-kernel or interactive-engine paths.

The oscillator is built into CIW. Its analytic demonstration in `adapters/oscillator.py` solves the underdamped equation `q'' + 2γq' + ω₀²q = 0`, with energy `m(v²+ω₀²q²)/2` and energy derivative `−2mγv²`. Its recording uses uniform, endpoint-excluded sampling and labels the source as synthetic. The local `simulation.oscillator` generalizes those supplied-model parameters within a smaller retained-output envelope and also propagates an explicitly supplied initial covariance. It is not the donor's fixed 768-sample demonstration, Julia Tsit5 provider, native ABI, stateful simulation controller or checkpoint implementation.

The native curvature profile documented by CIW pins [Notations-Surface-RunTime at bbc535af29c30997e56fd120320c570830676462](https://github.com/atomtrapping/Notations-Surface-RunTime/tree/bbc535af29c30997e56fd120320c570830676462), licensed MPL-2.0. Reviewed scientific paths are `src/geodesic_testbed/jacobi.py`, `engine/transfer.py`, and `engine/spaceforms.py`. Its native operation integrates the transverse Jacobi equation by RK4 on a caller-declared arclength grid. It retains both lateral and heading columns and the full starting covariance; no embedded path or calibration is inferred. The local `geometry.curvature-transfer` independently implements that constant-coefficient RK4 equation and also retains a closed-form comparison. It does not report that a native provider ran or issue a native CIW transfer-record schema.

No donor implementation has been copied or vendored. These original local kernels use public analytic equations under Orphic-specific versioned contracts. Future incorporation or modification of donor implementation code requires a separate license assessment. Existing `geometry.flat-torus`, `geometry.sphere-geodesic`, and other scientific methods are unchanged; a curvature-transfer reference is distinct from quotient-lattice geometry or a declared-sphere path.

## Request and receipt boundaries

Each request declares `contract`, `tenantId`, `operationId`, `frame`, `partial`, `inputObservationIds`, `sourceObservationIds`, and `data`. The two source arrays must contain exactly the same unique set, with 1–64 bounded references. The frame is caller-declared; the result also declares its mathematical quantity order and basis. No source lookup, calibration, frame conversion, time resampling or observational support is silently inferred. Missing initial components remain null except where an exactly zero transfer coefficient makes a particular output independent of that missing component.

Every receipt retains input and content digests, source lineage and source partiality. Its standing is `UNADMITTED`, with `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false`, and `executionAuthorized: false`. No computed trajectory becomes canonical physical state. Retained-series playback reads samples; it does not advance hardware, reproduce a native provider or restore a continuation checkpoint.

Requests and result bodies are checked as finite, acyclic, plain JSON before hashing: accessors, symbols, sparse arrays, hidden fields, executable hooks and nonfinite numbers are refused. Limits are 58 KiB, depth 32 and 4,096 nodes, plus deterministic method-specific caps. These limits apply during synchronous request validation as well as worker execution.

## Oscillator contract

`simulation.oscillator.request.v1` data fields are `massKg`, `omega0RadPerSecond`, `gammaPerSecond`, `initialState: [q, v]`, `durationSeconds`, `sampleCount`, and `initialCovariance`. State components can be null. The initial covariance is null or `{matrix: [[qq,qv],[vq,vv]], basis: "assumed", note}`. SI quantity units are explicit in names and receipt metadata: displacement metres, velocity metres/second, time seconds, mass kilograms, energy joules, and energy rate joules/second.

The method accepts mass `10⁻⁶–10⁶ kg`, frequency `10⁻⁶–100 rad/s`, `0≤γ<ω₀`, duration `10⁻⁶–16 s`, at most 16 samples, initial components of magnitude at most `10⁶`, and covariance entries of magnitude at most `10⁶`. It refuses damping horizons above 300. The difference `(ω₀−γ)(ω₀+γ)` and a small-phase sinc expansion stabilize near-critical underdamping without changing the model to critical or overdamped motion.

The local transfer matrix is evaluated analytically at each `tᵢ = duration*i/sampleCount`, excluding the interval endpoint. The receipt retains `timeSeconds`, `q`, `v`, `energy`, `energyRate`, transfer matrices and determinant comparison against `exp(−2γt)`. Unknown state does not become a zero or fabricated energy.

When supplied, the entire 2×2 starting covariance, including its off-diagonal correlation, is retained and propagated to the full `2N×2N` joint state covariance across all playback samples. Its ordered basis is `q@0,v@0,q@1,v@1,...`. The deterministic model induces cross-time covariance; independence is never assumed. No parameter uncertainty, process noise or nonlinear energy uncertainty is inferred. A null covariance remains `UNKNOWN` and yields a null joint matrix.

## Curvature-transfer contract

`geometry.curvature-transfer.request.v1` data fields are `arclength`, `gaussianCurvature`, `units`, `initialPerturbation: [lateral, heading]`, `startingCovariance`, and `relativeTolerance`. Length units are `m`, `mm`, or `normalized_length`; angle is `radian`, and curvature is inverse declared length squared. Covariance entries respectively carry length², length·radian, and radian². No conversion occurs.

The bounded profile accepts 2–64 strictly increasing arclength samples starting at zero, end at most 8, constant `|K|≤1`, perturbation components of magnitude at most 0.1, covariance entries of magnitude at most one, and relative tolerance in `(0,0.01]`. Each step retains the native profile's condition `|K|*h²≤0.01000000000001`. The 64-sample ceiling is narrower than CIW's 128-sample source ceiling to keep the full local receipt within its retained envelope.

The fundamental transfer solves `Φ'=[[0,1],[-K,0]]Φ`, `Φ(0)=I`. Its independent reference is `[[cn_K(s),sn_K(s)],[-K*sn_K(s),cn_K(s)]]`, using cosine/sine for positive curvature, cosine-hyperbolic/sine-hyperbolic for negative curvature, and `[[1,s],[0,1]]` for zero curvature. Small phases use sinc/sinhc series. The receipt preserves both matrices, signed separation/heading, determinants and absolute matrix differences. `relativeTolerance` concerns the heading linearization reference, not RK4 integration error. A single run explicitly leaves step-refinement convergence unestablished.

The retained heading scale `sqrt(24*tolerance)/max|cn_K|` identifies a leading-order reference only. It does not certify the omitted higher-order remainder or lateral-offset validity. A supplied heading above that scale makes the result partial. Positive-curvature conjugate arclength `π/sqrt(K)` is a Jacobi focusing reference; near initial/conjugate singularities no heading inversion is supplied. No global cut locus, minimizing-path property, physical geometry, embedding or calibrated measurement is established by this curvature declaration.

When supplied, the full starting covariance is propagated as `Φ C₀ Φᵀ`. Marginal matrices do not imply independence; the receipt retains the cross-time rule `Φ(s) C₀ Φ(t)ᵀ`. It does not manufacture a missing starting matrix or add a process-noise model.

## Numerical refusal and verification

Starting covariances require exact symmetry and a strict nonnegative Cholesky residual; zero pivots require zero residual cross terms. There is no clipping, jitter or assumed independence. A matrix near the PSD boundary may be conservatively refused after binary64 roundoff. Covariance transport uses a factor Gram product. Nonzero arithmetic products or quotients that underflow to zero are refused rather than represented as exact zero uncertainty; nonfinite arithmetic is also refused. This is a conservative numerical workload profile, not arbitrary-precision mathematics.

`tests/dynamics-reference.test.ts` contains 15 focused tests covering deterministic custody, analytic oscillator states/energy/determinants, correlated joint covariance, near-critical damping, missing state and covariance, all three curvature signs, exact flat transfer, RK4/refinement comparison, conjugate references, strict covariance/underflow refusal, numeric/JSON/lineage bounds, and maximal retained-output sizes. Owned-file ESLint and the project TypeScript check pass.

An independent reviewer additionally compared 29 synthetic cases under Node 22 against SciPy matrix exponentials: 24 oscillator cases and five curvature signs/magnitudes. Maximum oscillator state error was `4.3×10⁻¹⁴`, energy/rate error `3×10⁻¹³`, and joint covariance error `9.1×10⁻¹⁴`. Curvature analytic transfer error was `8.9×10⁻¹⁶`; RK4 transfer and propagated covariance differences were respectively `2.1×10⁻⁷` and `1.5×10⁻⁷` over 1.6 declared length units with 0.05 steps. These are bounded synthetic numerical comparisons, not field validation, native donor qualification or universal error bounds.
