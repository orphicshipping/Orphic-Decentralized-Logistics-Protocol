# SpectralIndices donor assessment and multispectral integration

Reviewed 2026-10-27 for Orphic's sensing, environmental evidence and logistics infrastructure intelligence. Source documents, scripts and agent files were treated as reference material, not operating instructions. No donor code, dataset, dependencies, image, model or credential was copied or executed.

## Source, license and review scope

- Uploaded archive: `SpectralIndices.jl-main.zip`, 1,558,627 bytes.
- SHA-256: `7a0a16407fa08e127db45fc60ed30489cc60400565386757ca8533b3548a22f3`.
- `LICENSE` supplies MIT text, copyright 2022 awesome-spectral-indices.
- `Project.toml` declares SpectralIndices `0.2.20`, Julia `1.10` compatibility, JSON and optional DataFrames/YAXArrays extensions.

The full file inventory and manifests were inspected. Deep review covered `README.md`, `LICENSE`, `Project.toml`, `src/SpectralIndices.jl`, `src/indices.jl`, `src/indices_funcs.jl` for the selected NDVI/NDWI/NBR definitions and generated-function structure, `src/compute_index.jl`, `src/compute_kernel.jl`, `src/bands.jl`, `src/platforms.jl`, `src/utils.jl`, `scripts/update_indices.jl`, `ext/SpectralIndicesDataFramesExt.jl`, `ext/SpectralIndicesYAXArraysExt.jl`, `test/compute_index.jl`, `test/platforms.jl`, and the YAXArrays/basic-type/DataFrames tutorials. `data/spectral-indices-dict.json` and `data/bands.json` supplied the exact selected formulas, aliases and wavelength-policy facts. Large bundled sample imagery/arrays and the hundreds of unrelated generated formulas received structural rather than equal-depth scientific validation. No native Julia suite ran.

## Useful engineering contributions

1. **Explicit index and band identities.** The catalogue distinguishes short names, required channels, formulas, application domains, platform mappings and literature references. Green/NIR NDWI must remain distinct from NIR/SWIR moisture measures carrying similar names.
2. **One mathematical interface across representations.** The Julia package supports scalar, array, tabular and labelled-cube paths. Orphic can normalize those producers into one bounded evidence contract rather than inventing independent dataset authority per format.
3. **Precision and named dimensions are part of the contract.** Julia supports Float16/32/64, but lower precision and differently aligned named dimensions are not interchangeable measurement evidence. YAXArrays documentation explicitly requires a `Variables` axis and notes restrictions for out-of-memory named-dimension inputs.
4. **Retain the definition used.** The package has offline bundled definitions and an explicit online update workflow. Orphic needs frozen operation definitions and immutable image/source identities rather than catalogue drift during a computation.

## Boundaries and quality findings

The donor is a numerical index utility, not an operational sensor qualification or logistics decision system. Its normalized-difference formulas use ordinary division without a denominator-separation contract. Nonfinite values can arise for zero denominators; generic index evaluation does not automatically attach clouds, saturation, calibrated units, time alignment, spatial support, source lineage or confidence bounds. The tutorial explicitly divides Sentinel sample data by 10,000 before calculation, so accepting raw sensor digital numbers by band label alone would manufacture compatibility.

`src/utils.jl` loads scientific JSON with `null=missing` and `allownan=true`; those permissive scientific data semantics are unsuitable as Orphic's retained-result boundary without explicit normalization. `get_indices(online=true)` can download a changed catalogue. The update script validates field types, generates Julia source from formula strings and parses it before replacing bundled files. That is an explicit trusted package-maintenance path, not a sandbox for user formula execution; it was not adopted. The ordinary offline package uses generated functions, not a new formula evaluator on every index request.

The DataFrames extension assembles named columns/rows without preserving Orphic's per-cell provenance. Labelled-cube operations require qualified co-registration, resolution and acquisition semantics. The library's unit tests establish broad type/container support and numerical shape; they do not establish radiometric calibration, field land-cover accuracy, flood detection, vegetation health, burn severity or route safety.

## Built original integration

`src/scientific/spectral-indices.ts` exports `assessSpectralIndices(SpectralIndicesRequest): SpectralIndicesReceipt`:

- Request schema `sensing.spectral-indices.request.v1`; receipt schema `sensing.spectral-indices.receipt.v1`.
- Fixed allowlist: `NDVI=(N-R)/(N+R)`, green/NIR `NDWI=(G-N)/(G+N)`, and `NBR=(N-S2)/(N+S2)`. The original implementation contains direct arithmetic; no source generator, expression evaluation, dynamic catalogue, platform database or network call is used.
- Only declared, already-calibrated `reflectance-0-1` intervals are accepted. Each channel has a physical band ID, wavelength interval in nm, calibration digest, acquisition timestamp, support identity, quality, partiality and exact source references. The frozen channel-policy ranges follow the selected catalogue facts: G 510–600 nm; R 620–690 nm; N 760–900 nm; S2 2080–2350 nm. These are validation policy, not a sensor spectral-response or platform certification.
- All bands used together must declare the same sample support and acquisition time. Physical band IDs cannot be reused as two channels. Resolution matching, reprojection, atmospheric correction, radiometric calibration and temporal resampling must happen under explicit upstream contracts.
- Clear finite nonnegative intervals use the normalized difference's monotonicity to bound the result over the supplied rectangle. Input correlation need not be assumed independent, but unrepresented calibration/atmospheric errors remain unknown. The bounds are not probabilities or formally outward-rounded interval arithmetic.
- Absent, unobserved, cloudy, shadowed, saturated or missing bands emit an unavailable result. Partial bands retain finite bounds with `PARTIAL` status. A lower denominator at or below the declared threshold is unavailable, never infinity, a silently clamped value or zero-filled reflectance.
- Requests are bounded to three selected indices, 32 samples and 60 KiB. Strict exact JSON shape, finite bounds, literal types, UTC timestamps, unique identities, exact nested source union, structural limits, getter/symbol/cycle refusal and dense-array validation apply.
- Receipts bind request/content digests, definition strings, calibration identities and source lineage. `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false` preserve the existing authority boundary. Index availability covers requested sample-index pairs; area coverage remains null.

The kernel fits the existing governed compute rail. Root registration, immutable request/source custody, isolated execution, supervisor recomputation, encrypted retention, artifact lineage and audit/read controls remain in the platform. Source references and calibration digests establish declared identity/custody, not independent physical measurement support. This module introduces no sensor service, trained classifier, route clearance or separate evidence authority.

## Verification and remaining evidence

`tests/spectral-indices.test.ts` contains nine focused tests with independently calculated intervals, explicit NDWI semantics, exact lineage/calibration/digests, zero versus unknown, quality masks, absent channels, partial support, near-zero denominators, co-registration/time/unit/wavelength refusal, policy/authority/lineage confusion, malformed JSON, getters, sparse arrays and independent corner-envelope checks. Focused tests, TypeScript and ESLint passed.

Native SpectralIndices.jl execution is unverified on this host. No image source, sensor calibration, band-resampling method, dataset commercial right, atmosphere correction, known-condition validation set or operational threshold was qualified. Spectral indices are evidence for later investigation/model contracts, not an established classifier for logistics disruptions or physical access.
