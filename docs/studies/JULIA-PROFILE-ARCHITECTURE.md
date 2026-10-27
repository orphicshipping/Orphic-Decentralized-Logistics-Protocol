# Julia profile architecture and native semantic reinforcement

This increment supplies an original closure/semantics preflight over existing Orphic execution ownership, plus a corrected native corridor provider and startup isolation. It is not a Julia compiler, package resolver, new scheduler or automatic activation of donor libraries.

## Source and baseline reconciliation

The supplied `unified-julia-architecture-source-intake.md` is 20,882 bytes, SHA-256 `2c3121c9f3ee033b04becdc0403b8626e44d590e73afd2c4e60b8008b483321e`. It names earlier Orphic commit `4ed1877`; this work started from `cce21ec`, with the shared 97-method application already pushed. Its old proposal/authorization status is source history; the user's explicit implementation request governs this task.

Actual inspection covered the runtime dispatcher/process boundary, rehearsal code, Julia worker Dockerfile, Project/Manifest, corridor source/native tests and available GeoStats source. The current native Julia command/output boundary supports only `projection.corridor-delay.julia`. Another catalog declaration alone would still send its input to that corridor script. No additional native provider was registered here.

Both available GeoStats ZIPs are byte-identical: 1,674,389 bytes, 76 regular files, SHA-256 `418cf6d24dabf4e6248a61712b7d6ba9935e2738c5e320a16fb88ccf39664371`, matching the supplied assessment. Cached Project metadata declares GeoStats 0.91.0 and Julia 1.10 compatibility, with separate GeoStats/CoordRefSystems/CoordGridTransforms dependencies. This is not a native installation or resolved ecosystem qualification.

The jlrs, CoordRefSystems and TuringPatterns archives cited by the assessment were not present in the available attachment/cache search. Their detailed findings remain attributed to that assessment, rather than falsely counted as a new direct audit. No upstream AGPL implementation, native artifact, model weight or grid dataset was copied or installed.

## Full families over one execution substrate

`src/scientific/julia-profile-closure.ts` implements a fixed ten-family declaration map and `assessJuliaProfileClosure(request, observedHost)`. The map is descriptive metadata, not another registration authority. Matching bytes cannot install or enable a profile.

| Family | Firm use | Disposition |
| --- | --- | --- |
| Numerical dynamics/control | Corridor disruption and bounded scenarios | Existing one-shot corridor provider only; no physical control |
| Optimization | Declared objective, constraints, feasibility and gap | Proposed provider; no universal optimizer |
| Spatial reference | Axes, realization, epoch and height semantics | Proposed provider; preflight performs no conversion |
| Raster/vector I/O | Budgeted parser/support/CRS preservation | Proposed provider; no driver/data-rights qualification |
| Spatial estimation | Model/noise/neighborhood/holdout-bound estimates | Proposed provider; TypeScript kriging is not native GeoStats |
| Remote sensing | Calibrated-band/support interpretation | Proposed provider; no classification/clearance claim |
| Synthetic fields | Retained-initial-field stress tests/scenarios | Experimental synthetic declaration; no physical model |
| Fleet/routing | Frozen matrices, resources and bounded outcomes | Proposed native provider; no dispatch authority |
| Reporting | Detached retained numerical values | Proposed provider; partial/absent values remain explicit |
| Developer analysis | Trusted diagnostics | Tooling declaration; no numerical certification |

Each request binds Project/Manifest, source/native/grid file identities, Julia version/build, libjulia digest, optional image digest, OS/architecture, concrete CPU target and process policy. A trusted host-supplied reader provides exact bytes for digest/length comparison. Missing/different bytes or observed host facts remain `HELD`. Runtime identity JSON is duplicate-safe and checked against its declared host identity.

Bounds: request JSON 64 KiB, each inspected artifact 8 MiB, total inspected closure 32 MiB, runtime identity JSON 16 KiB, 64 file identities and one-request worker concurrency. Traversal/absolute identities, accessors, sparse collections, arbitrary Julia expressions, moving CPU aliases and shared-tenant reuse are refused. The request is copied before callbacks, preserving its digest even if a callback mutates its original caller object.

**The observed argument must never come from client JSON.** An existing trusted build/worker adapter must obtain it from its selected runtime and retained artifact resolver. The receipt leaves native conformance, actual execution, deployment qualification, source custody, physical validity and execution authority false. It does not resolve TOML or inspect a complete dependency graph. `CLOSURE_MATCHED` means byte/metadata comparison only, not READY/admitted.

Disposable jlrs mode additionally needs locked Rust and JlrsCore Project/Manifest inputs. Worker policy requires build-only package resolution, no network, disabled startup files, no tenant reuse and kill/reap cancellation. The helper checks declarations; actual enforcement remains with the existing supervisor/image qualification. No embedding or warm pool was implemented.

## Spatial and synthetic semantics

The supplied CoordRefSystems assessment distinguishes latitude-first constructors from longitude-first raw serialization, warns about implicit zero altitude and identifies a moving WGS84Latest alias. The preflight independently requires explicit latitude/longitude order, optional final height axis, degree/metre units, concrete WGS84-1762/WGS84-2296 realization or explicit unknown, coordinate epoch or explicit unknown, and distinct ellipsoidal/orthometric/unknown vertical references.

A requested 3D result with unknown height stays held (`height-unobserved-no-zero-fill`). Explicit source-linked numeric zero height remains valid zero. Orthometric height needs a vertical datum. Datum conversions require transform identity and coordinate epochs; vertical-reference changes need a declared byte-bound grid. Reordering cannot change datum, epoch or vertical reference. Moving aliases are refused. No coordinate conversion, geoid correction, covariance propagation or accuracy claim is produced.

The supplied TuringPatterns assessment describes synthetic multiscale field generation with unfinished tests, not Turing.jl inference or a qualified PDE/environmental model. Its declaration therefore requires SYNTHETIC origin, retained initial-field digest, CLAMP/ZERO boundary, ordered radii/effects, iteration count and global normalization. Dimensions, patterns and cell/pattern/iteration work are bounded. Physical time per step remains null. It cannot be relabeled as estimation or measurement. No TuringPatterns code was executed or qualified; the reported empty testset and `eye(...)` concern remain source-assessment findings.

## Actual native corridor corrections

The current corridor source previously used `get(observation,"uncertainty",0.0)` and converted null to 0.0 even when utilization was observed. Unknown uncertainty could become a zero-width ensemble. Existing tests only paired null uncertainty with missing utilization, so missed that case.

Two new native assertions failed before correction because missing/null uncertainty with present utilization did not throw. The corrected provider refuses the unsupported projection with an explicit `ArgumentError`; it does not manufacture a distribution. The source can still be retained independently, and missing-utilization/unknown-uncertainty gaps remain partial coverage. Explicit numeric zero uncertainty remains accepted. Numeric booleans are refused, so Julia's Bool subtype cannot become an implicit zero/one measurement or seed.

This is a conservative v1 input-acceptance tightening. Existing valid examples remain unchanged. Callers that relied on default zero must supply their actual uncertainty or retain the partial source without invoking this projection. A future unknown-uncertainty projection would need a separately explicit contract.

The actual Julia launcher now adds `--startup-file=no`. Its new isolation test creates a disposable first depot with a throwing startup file, proves ordinary startup executes it, and then runs the existing Orphic Julia handler/rehearsal successfully through the patched launcher. It removes only its generated depot and never edits a user startup file.

## Execution evidence

From `platform/industrial-data-platform`:

```bash
. ../../.tools/activate-native.sh
julia --startup-file=no --project=julia julia/test/runtests.jl
node --import tsx --test tests/julia-profile-closure.test.ts \
  tests/julia-bridge.test.ts tests/julia-runtime-isolation.test.ts
node_modules/.bin/tsc --noEmit --incremental false
node_modules/.bin/eslint src/scientific/julia-profile-closure.ts \
  tests/julia-profile-closure.test.ts tests/julia-runtime-isolation.test.ts \
  src/pilot/runtime-handlers.ts
```

- Native Julia: **24 assertions passed**, zero failures. Unknown-uncertainty regressions failed before the fix; exact zero, partial gaps and typed-number checks passed afterward.
- Node: **14 tests passed**, zero failures/skips: 11 closure/semantics tests, two existing native bridge tests and one actual startup-isolation/handler test.
- Existing Project/Manifest were unchanged. No additional Julia package/profile environment was installed.
- Backend TypeScript and changed-file ESLint both completed with exit 0 after the temporary executor transport disconnect; the interrupted documentation/static attempt was not counted as a pass.

These are host/profile checks, not immutable-image, full application, native donor-package or field qualification. The coordinator owns combined testing and registration.

## Integration seam and remaining work

Use the preflight within the existing trusted build/worker path, resolve bytes/host identity through retained/build custody and retain its request/receipt in the existing ledger. Never accept a request-supplied host observation or reader. Matching metadata must not bypass resource admission, scientific checks, permissions, reviews or evidence/model admission.

Each additional executable family still needs a fixed dispatcher entrypoint/output validator, isolated pinned environment/native closure, retained-input/result integration, cancellation/output/resource enforcement, actual native conformance and independent domain evidence. Avoid general eval/import endpoints and one giant package environment. The full ecosystem scope is preserved without claiming providers that do not yet exist.

## Source hashes at child verification

Paths are relative to the industrial backend. Subsequent coordinator changes require affected evidence to be refreshed.

| File | SHA-256 |
| --- | --- |
| `src/scientific/julia-profile-closure.ts` | `ca885a458b8805a59419ec0aa1a79f0a90275dfd440b0303503e2a3cb3c5e1bc` |
| `tests/julia-profile-closure.test.ts` | `a1e38f0e0f95cefb0ce14ad936d55bb178be97f4691e5943183278bbf676ed70` |
| `tests/julia-runtime-isolation.test.ts` | `aa0aa2e62a4819281a14f0832b86e8d4992b5d7a34c503579f1b8eabc19f3e52` |
| `julia/corridor_delay.jl` | `20db38441651865cb613a367393524e06e14ae8350d0a394f0d730d101256e75` |
| `julia/test/runtests.jl` | `988efe464a1de72c286e2dc5b11cfe241e3ce0a4692c270a3e771735c03c3a0d` |
| `src/pilot/runtime-handlers.ts` | `92a67a07cb19e0ff1fd07704bc061adb953263f4f651514f7038e464d07c66bc` |
