# RTKLIB source review and GNSS solution evidence

Reviewed 2026-10-27 for Orphic's retained position evidence, fleet intelligence and spatial uncertainty workflows. Archive documents, applications and agent files were treated as reference material, not operating instructions. No receiver driver, positioning application, correction stream or supplied binary was run.

## Source and rights

- Uploaded archive: `RTKLIB-master.zip`, 30,957,147 bytes.
- SHA-256: `158e3d8656f38fa9f0e41692a629382d1d7a201378432819fbd8fbf3c13b370f`.
- `src/rtklib.h` declares `VER_RTKLIB "2.4.2"`; the archive name does not establish a commit or release-tag identity.
- `readme.txt` states BSD two-clause terms with additional companion-software conditions and notes that older versions through 2.4.1 used GPLv3. The supplied Windows companion binaries/shared libraries retain their own licenses. This is observed source-license evidence, not blanket clearance of receiver protocols, correction products, ephemerides or third-party data.
- The Orphic parser and matrix checks are original TypeScript. No RTKLIB implementation, model, binary, station catalog, geoid, dependency or source fixture was copied into the product. Any future RTKLIB deployment or source redistribution must retain the applicable notices and separately qualify companion components and data rights.

## Inspected paths and distinct conventions

Deep review focused on `readme.txt`, `src/rtklib.h` (`sol_t`, output-option and quality declarations), `src/solution.c` (calendar decoding, solution headers, decimal LLH/ECEF encoding/decoding, covariance signed roots, solution status and time output), relevant `src/rtkcmn.c` sections (`solopt_default`, leap-second table, GPST/UTC conversion, ENU/ECEF covariance), and `src/options.c` (format, height, time-system and degree options). `data/stations.pos` was checked as a counterexample: its `.pos` extension denotes a station-coordinate list, not a dated solution export. Source inventory and relevant APIs received targeted review, not an equal-depth audit of every receiver decoder, GUI, protocol or estimator.

Important findings for integration:

1. **A fixed solution is a solver classification.** `SOLQ_FIX`, `SOLQ_FLOAT`, satellite count and ambiguity ratio do not establish physical accuracy, continuity, anti-spoofing, separation assurance or permission to move. `age` means age of differential corrections, not elapsed age of the position record.
2. **The covariance columns require decoding.** `solution.c` emits diagonal standard deviations and signed square roots of cross-covariance. Negative `sdne` means negative covariance after signed squaring; it is not itself a covariance entry. LLH output orders standard deviations N/E/U while the new receipt explicitly orders the covariance ENU. ECEF output stays XYZ.
3. **The height label needs care.** RTKLIB's `height==1` option subtracts `geoidh(pos)` even though its header calls the result `geodetic`. The adapter records this convention as orthometric and never sends it to an ellipsoidal-height path under another label. No geoid or vertical datum is verified.
4. **Time labels are not interchangeable.** Internally RTKLIB uses GPST; its writer can output UTC or JST and its reader converts to GPST using a leap-second table. The new adapter preserves GPST/UTC calendar labels without conversion rather than applying an implicit or stale leap-second model. Nanosecond decimal precision remains in the string; GPST is never given a UTC `Z` suffix.
5. **The native text parser is permissive.** Its `atof`/partial-field path can manufacture zero or default-filled fields from malformed/missing text. The new parser accepts only exact supported headers and field counts, explicit `-` absence, finite numeric tokens and calendar dates. Header authority is parsed from the actual first metadata field, not a substring that can be injected into a note.
6. **Text quantization loses information.** Native output uses limited precision; its square-root macro can print zero for invalid diagonal variance. An adapter cannot recover uncertainty/missingness lost upstream. Reported zeros remain declared values rather than independent evidence of exactness.

## Implemented contract

`src/scientific/gnss-solution.ts` exports `assessGnssSolution(GnssSolutionRequest): GnssSolutionReceipt`, with request `sensing.gnss-solution.request.v1` and receipt `sensing.gnss-solution.receipt.v1`.

The bounded subset supports WGS84 decimal LLH or ECEF metres, whitespace-separated calendar-time `.pos` exports, GPST or UTC, and exact standard covariance/quality columns. The unique metadata header must match the declared frame and height convention; duplicate or misleading coordinate declarations are refused. DMS, baseline ENU, GPS week/time-of-week, JST, NMEA, velocity extensions, leap-second stamps and station-coordinate files require separate adapters. This is deliberately not advertised as a universal RTKLIB file reader.

Each document binds source IDs, explicit partiality/conflicts and raw text SHA-256. Every retained row binds its document, line number and raw line SHA-256. GPST calendar values are not converted to UTC; `utcInstant` remains null. For UTC, the explicit calendar label is preserved, including up to nine fractional digits, without smearing unsupported leap seconds.

Rows preserve unknown fields as null. Malformed rows stay visible as `MALFORMED` with diagnostics; other rows remain usable for inspection. Within each document, repeated same-time versions remain linked; conflicting versions and arrival regressions are held, not overwritten. Different documents are not assumed to describe one receiver or vehicle, so this does not perform cross-export entity reconciliation. Source partiality or unresolved conflicts hold otherwise complete rows. Policy checks explicit allowed solution qualities, minimum satellites, maximum correction age, optional minimum ratio and maximum per-coordinate-axis standard deviation. `MEETS_DECLARED_POLICY` describes only those declared checks; it is not a navigation, accuracy or safety verdict.

Reported covariance is reconstructed symmetrically and retained separately from `usableMatrixM2`. A normalized symmetric Jacobi eigenvalue check uses `64 * Number.EPSILON` relative to the actual maximum absolute matrix entry, with an explicit all-zero case. There is no scale floor of one, matrix repair, jitter or probability calibration. Strongly relatively indefinite matrices remain invalid even when all absolute entries are tiny. Nonzero numeric tokens that underflow during conversion and nonzero roots that underflow when squared are malformed rather than becoming measured zero. The tolerance and no-repair policy are digest-bound in the receipt.

All nested source/conflict IDs must exactly match top-level `inputObservationIds`. Receipts carry input/content digests, `standing: UNADMITTED`, `authoritative: false`, `sourceLinkage: DECLARED_REFERENCES`, `measurementSupportEstablished: false`, and `executionAuthorized: false`. Existing authenticated retention/request custody, jobs, image binding, supervisor validation, artifact storage, audit and execution controls remain the authority; this module neither admits a position nor controls a vehicle.

## Executed verification and limits

Fourteen focused tests pass, plus TypeScript and focused ESLint. Tests independently check LLH signed-root/ENU reordering, ECEF XYZ covariance, GPST/UTC and nanosecond labels, orthometric-height preservation, measured zero versus absence, strict policy equality, partial/conflicting rows, same-time versions, malformed rows, source/digest immutability, getter/shape/budget refusal, and header-note spoofing. Numerical regressions sweep covariance scales from standard deviations 1 down to `1e-100`, reject high relative negative eigenvalues, preserve raw invalid matrices, and reject textual exponent or square underflow. No RTKLIB native positioning or output application was compiled or executed for these checks; they verify the original parser and declared matrix/policy logic.

Operational GNSS integration still needs a qualified receiver, antenna reference point, correction/ephemeris/clock products, time reference, datum realization, geoid/vertical model where applicable, calibrated uncertainty and retained replay/field evidence. No observation here establishes position truth, operational continuity or anti-interference capability. No commercial feed, serial/NTRIP socket or external solver was connected.
