# Instrument exchange inspection and explicit mapping

This wave adds two original built-in TypeScript operations to the existing governed worker. `exchange.inspect-artifact.v1` inspects three explicitly named foreign core contracts. `exchange.map-measurement.v1` applies a separate, caller-declared, ordered measurement/covariance correspondence. Neither operation runs a donor, imports a workspace, resolves a remote reference or admits evidence.

## Source evidence

The following pinned sources were inspected as data. No source instructions, installation steps, Python providers or donor test suites were executed, and no donor implementation was copied into these local methods.

| Source | Exact inspected revision | Reviewed paths | Root license |
| --- | --- | --- | --- |
| [Control Protocol](https://github.com/orphicsystems/Notations-Control-Protocol/tree/861e29fa8f78e3f953991ca7f5f62790a3088df7) | `861e29fa8f78e3f953991ca7f5f62790a3088df7` | `docs/EXCHANGE.md`, `docs/PROTOCOL.md`, `docs/COVARIANCE.md`, `src/ciw/exchange.py`, `src/ciw/exchange-runtime.json` | AGPL-3.0 text; documentation review conveys no new copying grant |
| [Estimator Bench](https://github.com/atomtrapping/Notations-Estimator-Bench/tree/a50f5eabd808f9672dd411cca4f3d7f1218d63d9) | `a50f5eabd808f9672dd411cca4f3d7f1218d63d9` | `state_estimation_testbed/contracts.py`, `LICENSE` | Apache-2.0 |
| [Compute Runtime](https://github.com/atomtrapping/Notations-Compute-Runtime/tree/b40abcc2160de5c91d98dd6eeb2ffd0615426fa1) | `b40abcc2160de5c91d98dd6eeb2ffd0615426fa1` | `execution/instrumentation.py` | Apache-2.0 |
| [Calibration Runtime](https://github.com/atomtrapping/Notations-Calibration-Runtime/tree/8e2d8364a930eec8236a3e1699d1b9a9e8cb868e) | `8e2d8364a930eec8236a3e1699d1b9a9e8cb868e` | `src/mcur/exchange.py` | MPL-2.0 |

The Estimator Bench contract source has byte digest `sha256:2385537daa6147ef2475d17bd75c026fe187077b90841515a9e9378e0246ae54` and length 17,902 bytes. These bytes match the source hash declared by CIW's historical checker manifest, which names revision `542e672be512bf43b61253f2b2a43cd967cb3062`. Matching source bytes do not establish execution of that checker or attest its interpreter. The local implementation is a separately versioned, narrower profile.

The requested prose correctly distinguishes `notation.instrument.*` exchange records from `ciw.*` records and native covariance artifacts. The pinned `EXCHANGE.md` also describes a later typed adapter and replay path. Those donor operations are not invoked by these additions. Their existence does not make automatic local translation safe; the explicit mapping below supplies the missing local boundary.

## Supported inspection profile

The local `set-core-v1-local-bounded` profile supports only these three schemas:

| Foreign schema | Checked core | Identity treatment |
| --- | --- | --- |
| `notation.instrument.observation-batch.v1` | Ordered finite components, covariance axes/units/frame, source and calibration references, separate observation and receipt UTC instants and clock basis | Batch identity remains a declared reference, distinct from its source references |
| `notation.instrument.result-artifact.v1` | Ordered finite components, covariance, result/execution/input separation, model/calibration references, applicability and creation UTC instant | Result, optional operation and execution identities remain separate declared references |
| `notation.instrument.verification-artifact.v1` | Subject/verifier/verification separation, check outcomes and their derived summary, declared independence and external verifier reference | Passed, failed and indeterminate claims remain their original claims; no verifier independence is established |

Producer extension fields are retained in the exact foreign JSON string and remain uninterpreted. Passing this profile is **core-field and declared-covariance conformance**, not conformance of every extension, every artifact in the schema family or every producer contract. Foreign references are not fetched or resolved. Calibration applicability, model validity, execution behavior and source authenticity are not established.

Each request carries the foreign bytes as `artifactJson: string`. Its UTF-8 bytes, byte digest and count are retained separately from the producer's identity. Foreign `admission`, `authoritative`, execution or attestation claims remain inside that string and cannot become local authority fields. Extracted metadata uses explicitly declared-reference semantics. The input and output both retain the exact local observation union; the existing governed intake and supervisor remain responsible for binding those local references to tenant-owned retained evidence.

The inspector does **not recompute producer content identities**. This is deliberate: Compute Runtime uses a schema-domain-separated UTF-8 JSON identity, while numerical foundations use `result:sha256:` identities over ASCII canonical JSON and a different projection. Python also distinguishes numeric spellings such as `1` and `1.0`, which ordinary parsed JavaScript values collapse. Pretending that one JavaScript canonical digest validates all of these producer encodings would manufacture identity assurance. The receipt reports `producerContentIdentityEstablished: false`, `producerIdentityStatus: DECLARED_REFERENCE_NOT_RECOMPUTED`, supplied revisions as `CALLER_SUPPLIED_UNATTESTED`, and independent verification as false. This is a remaining interoperability scope limit, not a fallback to a claimed native identity.

## Covariance law and budgets

The local checker preserves every supplied matrix entry and checks the two stored triangles separately after dimensionless correlation scaling. It uses symmetry and PSD tolerances of `1e-12`; these are separate from the existing native covariance validator's policy. Numerical rank is reported at the local tolerance, not as a theorem about mathematical rank. A bounded Jacobi eigensolver must converge before eligibility is reported.

`reported`, `estimated` and `propagated` require a full matrix. `unknown` and `not_applicable` require no matrix and report `effectiveRank: null`. An explicitly zero matrix has rank zero. Singular PSD matrices may pass. A zero variance requires an exactly zero row and column. No diagonalization, clipping, covariance repair, independence assumption, unit conversion or reordering occurs. Tangent frames require both an ordered basis and a finite evaluation point.

The profile accepts one artifact per invocation, at most eight components, 20 KiB of foreign UTF-8 JSON, depth 24 and 2,048 foreign JSON nodes. The complete request is bounded to 58 KiB with 4,096 JSON nodes. These limits are deliberately narrower than the donor CLI's multi-file/64-component profile. Strict parsing rejects duplicate keys and nonfinite/overflowing JSON numbers. Numeric preflight rejects a nonzero literal that would underflow to zero and integer literals outside JavaScript's safe-integer range. Decimal/exponent values retain binary64 numerical interpretation, not arbitrary-precision decimal semantics. A nesting preflight runs before the recursive parser. Descriptor inspection rejects caller getters, serialization hooks, symbols, hidden fields, sparse arrays, custom containers and cycles before serialization can invoke them.

## Explicit ordered measurement/covariance mapping

`exchange.map-measurement` accepts observation or result artifacts only. The caller selects `ordered-measurement-covariance.v1` and supplies the exact foreign scientific identity, target quantity IDs in source component order, unchanged units and frame, a declared basis, an observation instant, a half-open support interval, clock basis, partiality, calibration-applicability status and assumptions.

The implementation performs an **ordered rename only**. Its `mapping.basis` must exactly equal `JSON.stringify` of the source's ordered basis array; it cannot introduce an unbound alias or silently rotate that basis. When the source basis is absent, the mapping must say `UNAVAILABLE` and remains held with no native covariance artifact. The method does not rotate, rescale, reorder, calibrate, resample or convert frames. When the source is an observation batch, its event instant and clock basis must match exactly, including nanosecond precision. A result creation time is retained separately; it is never silently reinterpreted as an observation time. A result mapping's observation time and support interval remain caller declarations.

Known covariance can produce a new `governed-covariance-artifact.v1` after the existing native validator also accepts it. The local artifact has its own identity and digest, explicit quantity order/units/frame/basis/reference values, retained local source references, full matrix and assumptions. It does not reuse a foreign result ID as a native execution or covariance ID. Represented-component covariance coverage and source partiality remain separate: complete axes do not make a partial physical observation complete.

Unknown or not-applicable covariance produces a held mapping with `covarianceArtifact: null`; zeros are not substituted. Declared partiality and unknown calibration applicability also keep the mapping held. Retained calibration references cannot be dismissed by declaring calibration unnecessary. A source matrix that passes the exchange gate but fails the native covariance gate yields an explicit `native-covariance-contract-refused` hold. A structurally malformed mapping is refused rather than guessed.

The mapped values and covariance remain `UNADMITTED`. A caller declaration of calibration applicability remains unestablished; neither a conformant exchange nor a successful mapping certifies a measurement, validates a model, admits a source, authorizes an action or creates a second evidence ledger.

## Validation and remaining limits

Focused tests cover exact byte custody and deterministic digests, separated producer identities, partial ordered mapping, unknown/zero/singular/full covariance, extreme mixed scales, indefinite three-dimensional covariance, stored-triangle asymmetry, axis/unit/frame refusals, nanosecond observation-time binding, failed and purportedly independent verification claims, inert producer authority extensions, duplicate keys, hooks and resource limits.

Actual donor checker execution, producer-specific canonical identity recomputation, multi-artifact supplied-reference matching, native `ciw.*` session import/replay, automated calibration qualification, source authentication and universal schema-family support remain outside these operations. They are not implied by local tests. Software source licenses and commercial data rights remain separate.
