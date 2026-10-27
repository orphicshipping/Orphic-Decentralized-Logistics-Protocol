# DataFrames.jl assessment and bounded evidence-table integration

Review date: 2026-10-27. Target: Orphic's existing governed logistics and scientific computation rail.

## Source, scope and licensing

The uploaded `DataFrames.jl-main.zip` has SHA-256 `a4f5164ad9aef351e1590a9ed1fe12e103e530f2ad1fa8531215e97ead99b4ed` and contains 133 archive entries. Its `Project.toml` identifies DataFrames 1.8.2, UUID `a93c6f00-e57d-5684-b7b6-d8193f3e46c0`, with Julia compatibility `1.10`. `LICENSE.md` supplies the full MIT license with the DataFrames contributors' copyright notice. A future reuse of substantial licensed implementation or documentation must retain its notice. This integration copies no donor source, tests, documentation, dependency manifests or datasets; it is an original, smaller TypeScript contract for frozen typed exports.

The archive inventory, README, license, package dependencies and module exports were reviewed. Deep review focused on `docs/src/man/joins.md`, `docs/src/man/missing.md`, `docs/src/man/split_apply_combine.md`, `docs/src/lib/metadata.md`, the ownership/mutation portions of `docs/src/lib/types.md`, and the import/export and typed-display portions of `docs/src/man/importing_and_exporting.md` and `docs/src/man/working_with_dataframes.md`. Source review covered `src/join/composer.jl`'s `DataFrameJoiner`, metadata propagation and validation/dispatch paths and `src/join/core.jl`'s key preprocessing/equality paths. Tests were reviewed structurally with detailed attention to `test/join.jl`'s join types, empty relations, duplicate validation, special values and missing values, and the initial metadata support/propagation cases in `test/metadata.jl`. This is targeted review of the relevant transformation machinery, not equal-depth review of every text blob, benchmark or every supported DataFrames operation.

## Relevant engineering strengths

- Join cardinality is explicit. Duplicate keys can be validated on either side; unchecked many-to-many keys intentionally produce all combinations. Freight inputs that accidentally duplicate a facility, rate, booking or equipment row must not silently multiply demand or capacity.
- Missing-value semantics are a method choice. DataFrames exposes missing-key error/equality/non-equality policies and supports typed `Missing` values. Orphic should preserve missing capacity, price and supplier terms instead of inserting zero, treating null identities as the same entity, or silently dropping the left population.
- Schema and row ordering are distinct from printed presentation. The library supports explicit left/right result ordering and typed columns; ordinary rendering can omit rows/columns. Orphic receipts must bind the actual supplied rows and full schema, not a screen rendering.
- The Tables/DataAPI interfaces separate table interchange from concrete DataFrame internals. Frozen row/cell exports can enter Orphic without making the external mutable DataFrame its canonical state.
- Metadata propagation and mutable-column ownership are documented. `:note` annotations can propagate while other styles are generally invalidated; direct column mutation can leave metadata stale. Orphic needs immutable byte digests and explicit source lineage rather than treating arbitrary annotations as proof.
- Group transformation concurrency requires pure callbacks or explicit synchronization. This supports Orphic's existing deterministic, network-free computation contract; arbitrary Julia callbacks are not introduced into the credentialed API process.

These are library semantics and integration cautions, not claims that DataFrames is defective. Its mature generic behavior is broader than the restricted policy needed for a freight-evidence join.

## Built vertical slice

`src/scientific/evidence-table.ts` exports `leftJoinEvidenceTables(EvidenceTableJoinRequest): EvidenceTableJoinReceipt` and `evidenceTableDigest()`.

| Boundary | Contract |
| --- | --- |
| Request | `transformation.evidence-table.join-request.v1` |
| Receipt | `transformation.evidence-table.join-receipt.v1` |
| Method | `typed-many-to-one-left-join` |
| Registered computation | `transformation.evidence-table-join@transformation.evidence-table-join.v1` |

Each frozen table includes identity, content digest, explicit partiality, typed/unit-bound column schema, rows with identity, per-cell value/source references/absence reason, row source references and table source references. Its digest binds the entire table except the self digest. Request lineage must exactly equal the union of both tables' schema, row and cell references. These are declared references; actual source-document support is not inferred.

The join uses one explicitly named key on each side. Key scalar type and unit must match exactly. No unit conversion or scalar coercion occurs. Numeric join identities must be safe integers; fractional or large identities must be retained as strings rather than allowed to collide through binary64 rounding. Numeric data cells must be finite; negative zero is rejected explicitly rather than silently normalized during canonical serialization.

The right non-null key must be unique. Duplicates produce a digest-bound `HELD` receipt with the offending row identities and sources; the operation emits no guessed matches and no multiplied rows. Repeated left keys are valid. Null keys never match each other. With `nullKeyPolicy: reject`, any null key on either side holds the entire join with diagnostics; `never-match` preserves null-keyed left rows as unmatched.

A successful join preserves every supplied left row in original order. Both schemas remain visible under `left.` and `right.` column prefixes, including both key columns. Matched cells retain their original source references and absence reasons. Unmatched right cells contain `value: null`, no fabricated measurement sources, and an explicit unmatched-key reason. Observed zero and false remain observed values. Per-row sources include both schema claims and the selected rows/cells; the receipt's full read-set lineage includes all inspected input evidence. Unknown rows outside the frozen relations remain unknown, and a partial input or missing output remains explicitly partial.

JSON structural validation rejects unknown/authority fields, accessors, hidden fields, symbols, sparse arrays, foreign prototypes, duplicate schema/row identities, undeclared cells, malformed missing values and mismatched table digests. The bounded operation accepts at most 256 rows per table, 24 columns per table, 256 distinct source IDs and a 60 KiB canonical request. Those maxima are joint limits rather than a guarantee that their simultaneous maximum fits the API request bound.

All outputs bind input/table/content digests, tenant and full source lineage. `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false` and `executionAuthorized: false` are included in the content digest. Worker, retention, read/audit and admission authority remain in the existing platform.

## Interoperability and limits

A DataFrames producer can export a selected typed relation through its row/column or Tables interface, convert Julia `missing` to explicit JSON null with an absence reason, preserve large integer identities as strings, attach externally retained schema/row/cell source IDs and compute the Orphic frozen-table digest. An ordinary CSV file alone cannot preserve this full typed lineage contract; it needs a qualified normalization step and retained schema. No CSV parser, Julia serialization decoder, SQL engine or arbitrary transformation evaluator was added.

DataFrames.jl itself was not installed or executed in this integration, and no compatibility claim is made for arbitrary Julia `DataFrame` objects, decimal/categorical/complex values, mutable views or all Tables.jl implementations. Production execution of Julia DataFrames transformations would require a separately pinned worker environment and package/license/dependency qualification. This bounded adapter provides a real importable artifact contract and conservative operation now; it does not replace the mature DataFrames engine or claim its general performance.

Grouped aggregation, many-to-many joins, out-of-core storage, Arrow/Parquet/CSV ingestion, streaming joins, financial decimal arithmetic and full schema evolution remain separate features. No missing value is filled, no price/demand/availability is invented, and no quote, booking, supplier selection, dispatch or physical action is authorized.

## Verification

`tests/evidence-table.test.ts` covers independent expected joins and order, repeated left versus duplicate right keys, exact observed zero retention, unmatched/matched missingness, null-key refusal/nonmatching, empty relations, explicit partiality, key types/units, safe numeric identities, full table/request/receipt digests, tampered snapshots, malformed schema/rows/cells/lineage and bounded non-executable JSON. It also verifies source immutability and all authority/support flags. The original donor test suite was inspected but not executed; passing Orphic tests do not imply the Julia package or a live data source was qualified.
