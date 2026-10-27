# Local aligned observations and replicate covariance

Reviewed 2026-10-27. The local operations `science.align-observations` and `science.replicate-covariance` execute original bounded TypeScript in `src/scientific/acquisition-science.ts`. They construct declared numerical views over supplied observation references. They create no canonical observation type, alternate evidence store, state-space model, source connector or execution authority.

## Exact uploaded source

The reviewed archive is `Notations-Data-Intake-claude-daf-state-space-architecture-v8peqd.zip`, SHA-256 `c4dfebc8b742487adbf89a3f31da755c8f8af153f96f1153dddcc9f236a37431`. The archive comparison recorded in `/workspace/attached-integration-20261027/data-intake-exact-audit.json` identifies [source revision b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9](https://github.com/atomtrapping/Notations-Data-Intake/tree/b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9): all 537 uploaded regular files match, with no changed or extra files. The omitted `vendor/scout-retrieval-agent` gitlink is a separate source boundary, not installed or executed by these methods. The uploaded project's license is Apache-2.0. No donor implementation was copied or vendored into these original local kernels.

Deep review covered:

- `science/table.py`: typed sample/property identity, five absence categories, no positional joining, no numeric/string/Boolean sentinel substitution, and identity/condition collision checks.
- `science/structured_uncertainty.py`: ordered component/uncertainty correspondence, typed component units, and the distinction between observation coherence and a numerical covariance validator.
- `science/replicate_pairing.py`: one acquisition Record per run, exact scientific context, retained per-cell uncertainty, duplicate/ragged refusals, sample covariance with `n−1`, undefined zero-variance correlation and rank diagnostics.
- `science/admissibility.py`: explicit uncertainty kind, declared absence distinct from lost metadata, and method/condition/unit context for scientific property claims.
- `tests/test_replicate_pairing.py`: pairing-sensitive covariance, independent variance/correlation references, ragged/singleton/degenerate cases and rank-deficient derived variables.

The donor's gates are downstream scientific admissibility checks over existing evidence; they are not its ingest boundary. These local methods likewise do not claim evidence admission. The donor's table gate also permits some categorical/composite cells; this versioned local profile deliberately accepts numeric scalar cells only.

## Versioned request and aligned view

Both requests carry `contract`, `tenantId`, `operationId`, `inputObservationIds`, and `data`. The data contains ordered `columns` and `rowKeys`, explicit `contexts`, supplied `observations`, `missingPolicy`, and `rankRelativeTolerance`.

Each column declares a stable identity, property, unit, coordinate frame, measurement-method identity or null, and calibration status (`declared`, `not_applicable`, or `unknown`) with its applicable identity. Each context declares subject identity and named scalar scientific conditions. These declarations are referenced by cell and row keys rather than guessed from arrival order. Equivalent subject/condition contexts share a covariance group even when their context labels differ. Distinct subjects or condition values remain separate. A method or calibration change requires a different declared column; it cannot silently enter an existing column's replicate pool.

Each observation declares its source identity, sample/context/column keys, a single acquisition record identity, support, source partiality, conflict links, and separate uncertainty metadata. Support is an exact point or a nonempty half-open interval in a declared clock, or null when unestablished. No timezone conversion, interpolation, frame conversion, unit conversion or implied simultaneous timing is performed.

A cell contains exactly one of a finite numeric `value` or structural `valueAbsence`. The original five categories are preserved verbatim: `not_measured`, `below_detection`, `above_range`, `withheld`, and `lost_in_acquisition`. `value: null`, Boolean/numeric-string values, NaN and infinities are refused. A requested cell with no supplied observation receives the distinct view reason `OBSERVATION_NOT_SUPPLIED`; the method does not invent a claim that an instrument was never run. Its `value` stays absent. Duplicate candidate cells remain separate candidates with an explicit conflict reason; no last-value overwrite occurs.

The aligned view retains requested row/column order, every source candidate's observation and record references, exact support, value/absence, uncertainty, partial flag and conflict links. Missing, partial, conflicting or scientifically unqualified cells remain visible and make their row incomplete. Both supplied and referenced opposing sides of a conflict are excluded from complete pairing. The exact receipt source union includes every supplied observation and all conflict references, including excluded and duplicate candidates. `EVERY_RUN_DIFFERS_IN` names a condition that uniquely separates every acquisition in an otherwise shared context; it cannot distinguish a genuine changing condition from a leaked acquisition locator, and never pools those groups.

## Uncertainty and pairing

Source uncertainty carries `kind` (`stated`, `estimated`, `propagated`, or `absent`), separate `randomStd` and `systematicStd` magnitudes, method identity or null, and calibration identity or null. An absent uncertainty has both magnitudes null. A substantive kind requires at least one supplied magnitude. Negative, Boolean, nonfinite or string magnitudes are refused; unknown components remain null. No total variance is assembled from components, no independence is inferred, and no systematic correction is invented. A supplied uncertainty calibration conflicting with a declared column calibration holds comparability.

Unknown per-cell measurement uncertainty does not erase a valid paired value or prevent a descriptive replicate-scatter calculation: measurement-error uncertainty and observed replicate dispersion answer different questions. Unknown measurement method, calibration context, acquisition support, or scientific conditions does prevent a row from being asserted as a complete comparable replicate.

Within a replicate row, all ordered columns must name the same acquisition record and exactly matching support, including clock and interval convention. A record reused across requested samples is not counted as two replicate draws. Source observations have unique identities. Values are never paired by array position alone, and observations outside the requested row/context/column declarations are refused.

`refuse-ragged` preserves the donor's conservative behavior: any excluded row prevents that group's covariance estimate. `complete-cases-explicit` is a separately named local extension requiring caller selection. It permits only complete rows, retains all excluded row identities/reasons/source references, and marks the resulting subset partial. It does not assert unbiased selection or population representativeness. Neither policy computes pairwise-deletion covariances from different row subsets.

## Numerical scope

For at least two complete paired runs, the method reports means and the full sample covariance `Σ(xᵢ−x̄)(xᵢ−x̄)ᵀ/(n−1)`. The `n−1` convention is the sample-covariance estimator that is unbiased under the usual independent, identically distributed finite-moment assumptions; those assumptions are not established here. It does not divide by `n` to report population dispersion, divide again to manufacture uncertainty of the mean, subtract declared sensor noise, or reinterpret scatter as measurement-error covariance. Fewer than two complete runs yield a null estimate with an explicit reason, never a zero matrix.

The implementation centers differences relative to an observed anchor before summation, retaining small scatter beside a large common offset. Compensated summation reduces accumulation error. Nonzero products or quotients that underflow to zero and nonfinite arithmetic are refused. Zero-variance columns retain zero variance but undefined correlations as null. An out-of-domain correlation caused by roundoff becomes unavailable with an explicit reason; it is not clipped. One-column self-correlation is named as structural rather than a measured cross-correlation.

The covariance and actual paired source references remain available when rank deficient. A separate centered-sample numerical rank uses column max-absolute scaling and two-pass pivoted Gram-Schmidt with a caller-declared relative tolerance in `[10⁻¹²,0.01)`, bounded above by the structural centered rank `min(n−1,p)`. This is an explicitly different numerical diagnostic from the donor's covariance-pivot rule and published downstream cutoff. It does not certify positive definiteness, perform whitening, remove deficient variables or silently change an existing scientific method.

## Bounds, authority and verification

Requests and result bodies must remain finite plain JSON within 58 KiB, depth 32 and 4,096 nodes. Numeric input magnitudes are bounded by `10¹²`. There are at most 32 requested rows, eight ordered columns, 32 contexts, eight conditions per context, and 256 candidate observations; the combined structural/byte envelope can impose a tighter limit than the product of these individual maxima. Accessors, executable hooks, symbols, hidden fields, sparse arrays, cycles and nonfinite sentinels are refused before digesting. All numerical work is synchronous and deterministically bounded.

Every receipt retains input/content digests and the exact source union, with `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false`, and `executionAuthorized: false`. Results are bounded scientific views, not a canonical table, calibrated truth, independently verified evidence or a permit to act.

`tests/acquisition-science.test.ts` contains 17 focused analytic/adversarial tests: shuffled arrival order, all absence categories, source custody, paired/sample covariance and pairing reversal, full/deficient rank and degenerate correlation, explicit complete-case versus ragged policies, singleton null estimates, context separation and every-run condition changes, source uncertainty preservation, exact acquisition/support pairing, reused records, duplicates/conflicts, partial/unqualified context, large-offset scatter, arithmetic underflow, custom array prototypes, nested authority/tenant substitutions and strict JSON/value/lineage/resource refusals. The synthetic rehearsal uses three paired runs with values `(1,2),(2,4),(3,6)`, recovering sample covariance `[[1,2],[2,4]]` while preserving its deficient rank. No donor provider or data-acquisition hardware is executed by this verification.
