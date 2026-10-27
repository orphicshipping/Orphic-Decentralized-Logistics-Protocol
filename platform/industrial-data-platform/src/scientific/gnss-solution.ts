import { canonical, FoundationError, hashCanonical, sha256 } from "../foundation/canonical"

export type GnssSolutionDocument = {
  id: string
  coordinateFormat: "llh-degrees" | "ecef-m"
  timeScale: "GPST" | "UTC"
  heightReference: "ellipsoidal" | "orthometric" | "not-applicable"
  text: string
  partial: boolean
  conflictsWith: string[]
  sourceObservationIds: string[]
}
export type GnssSolutionRequest = {
  contract: "sensing.gnss-solution.request.v1"
  tenantId: string
  assessmentId: string
  inputObservationIds: string[]
  documents: GnssSolutionDocument[]
  policy: {
    allowedQualities: number[]
    minimumSatellites: number
    maximumCorrectionAgeSeconds: number
    minimumRatio: number | null
    maximumAxisStdM: number | null
  }
}
type GnssRow = {
  id: string
  documentId: string
  lineNumber: number
  rawLineDigest: string
  time: { calendar: string; scale: "GPST" | "UTC"; utcInstant: string | null } | null
  position: { format: "llh-degrees" | "ecef-m"; values: (number | null)[]; heightReference: GnssSolutionDocument["heightReference"] } | null
  quality: { code: number | null; label: string | null; satellites: number | null; correctionAgeSeconds: number | null; ratio: number | null }
  covariance: { axisOrder: "ENU" | "XYZ"; reportedSignedRootsM: (number | null)[]; reportedMatrixM2: number[][] | null; usableMatrixM2: number[][] | null; status: "PSD_WITHIN_TOLERANCE" | "INVALID" | "UNAVAILABLE"; toleranceM2: number }
  status: "MEETS_DECLARED_POLICY" | "HELD" | "MALFORMED"
  partial: boolean
  reasons: string[]
  duplicateOfRowId: string | null
  conflictsWithRowIds: string[]
  sourceObservationIds: string[]
}
export type GnssSolutionReceipt = {
  contract: "sensing.gnss-solution.receipt.v1"
  tenantId: string
  assessmentId: string
  inputDigest: string
  documents: { id: string; coordinateFormat: GnssSolutionDocument["coordinateFormat"]; timeScale: GnssSolutionDocument["timeScale"]; heightReference: GnssSolutionDocument["heightReference"]; sourceTextDigest: string; partial: boolean }[]
  rows: GnssRow[]
  policy: GnssSolutionRequest["policy"]
  covariancePolicy: { relativeEigenvalueTolerance: number; matrixRepairApplied: false; encoding: "signed-square-root-cross-terms" }
  coverage: { basis: "supplied-solution-rows-only"; meetsPolicyCount: number; heldCount: number; malformedCount: number; isPartial: boolean; continuousTrackingEstablished: false }
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const QUALITY = ["none", "fixed", "float", "sbas", "dgps", "single", "ppp", "dead-reckoning"]
const LLH_COLUMNS = "latitude(deg) longitude(deg) height(m) Q ns sdn(m) sde(m) sdu(m) sdne(m) sdeu(m) sdun(m) age(s) ratio"
const XYZ_COLUMNS = "x-ecef(m) y-ecef(m) z-ecef(m) Q ns sdx(m) sdy(m) sdz(m) sdxy(m) sdyz(m) sdzx(m) age(s) ratio"
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

/** Original strict parser of a bounded RTKLIB calendar-time whitespace .pos subset. No positioning solver runs. */
export function assessGnssSolution(request: GnssSolutionRequest): GnssSolutionReceipt {
  validate(request)
  const rows: GnssRow[] = []
  for (const document of request.documents) {
    validateHeader(document)
    const byTime = new Map<string, { row: GnssRow; fingerprint: string }[]>()
    let priorTime: string | null = null
    for (const [index, line] of document.text.split(/\r?\n/).entries()) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith("%")) continue
      if (rows.length >= 128) fail("At most 128 solution rows are accepted.")
      const row = parseRow(document, line, index + 1, request.policy)
      if (row.time && row.status !== "MALFORMED") {
        const key = row.time.calendar
        if (priorTime !== null && key < priorTime) row.reasons.push("solution-time-arrival-regression")
        priorTime = key
        const fingerprint = hashCanonical({ position: row.position, quality: row.quality, covariance: row.covariance })
        const prior = byTime.get(key) ?? []
        for (const version of prior) {
          if (version.fingerprint === fingerprint) { row.duplicateOfRowId ??= version.row.id; row.reasons.push("duplicate-solution-retained") }
          else {
            for (const [left, right] of [[row, version.row], [version.row, row]]) {
              left.reasons.push("same-time-solution-conflict"); left.conflictsWithRowIds.push(right.id)
              left.status = "HELD"; left.partial = true
            }
          }
        }
        byTime.set(key, [...prior, { row, fingerprint }])
        row.reasons = union(row.reasons)
        if (row.reasons.length) { row.status = "HELD"; row.partial = true }
      }
      rows.push(row)
    }
  }
  if (!rows.length) fail("A solution export must contain at least one data row.")
  for (const row of rows) { row.reasons = union(row.reasons); row.conflictsWithRowIds = union(row.conflictsWithRowIds) }
  const body: Omit<GnssSolutionReceipt, "contentDigest"> = {
    contract: "sensing.gnss-solution.receipt.v1", tenantId: request.tenantId, assessmentId: request.assessmentId,
    inputDigest: `sha256:${hashCanonical(request)}`,
    documents: request.documents.map((doc) => ({ id: doc.id, coordinateFormat: doc.coordinateFormat, timeScale: doc.timeScale, heightReference: doc.heightReference, sourceTextDigest: `sha256:${sha256(doc.text)}`, partial: doc.partial })),
    rows, policy: structuredClone(request.policy),
    covariancePolicy: { relativeEigenvalueTolerance: 64 * Number.EPSILON, matrixRepairApplied: false, encoding: "signed-square-root-cross-terms" },
    coverage: { basis: "supplied-solution-rows-only", meetsPolicyCount: rows.filter((row) => row.status === "MEETS_DECLARED_POLICY").length, heldCount: rows.filter((row) => row.status === "HELD").length, malformedCount: rows.filter((row) => row.status === "MALFORMED").length, isPartial: rows.some((row) => row.partial), continuousTrackingEstablished: false },
    sourceObservationIds: union(request.inputObservationIds), standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "RTKLIB quality codes, satellites, covariance, correction age and ambiguity ratio are reported solver claims, not independent accuracy, spoofing resistance, availability or safety evidence.",
      "GPST and UTC labels are retained without conversion. GPST calendar strings are not UTC instants; no leap-second table, clock correction or epoch propagation was applied.",
      "Only WGS84 decimal-degree LLH or ECEF, whitespace-separated calendar time, and the exact supported column headers are parsed. DMS, ENU baseline, week/tow, JST, NMEA, velocity extensions and leap-second stamps require separate contracts.",
      "RTKLIB's geodetic output-height option subtracts geoid height; it is recorded here as orthometric, never relabeled ellipsoidal. No geoid model, datum realization or physical frame was verified.",
      "Cross-covariance columns are signed square roots in metres, not covariance entries. The reconstructed ENU or XYZ covariance remains conditional on the producing solver; rounding may affect PSD checks.",
      "PSD checking uses 64 times binary64 machine epsilon relative to the actual maximum absolute covariance entry, with an explicit zero-matrix case. No covariance repair, scale floor, diagonal jitter or probability calibration is applied.",
      "RTKLIB may already have rounded small values or replaced invalid diagonal variances with printed zero. This adapter retains reported zeros and cannot reconstruct missingness lost upstream.",
      "An unknown quality, satellite count, covariance component, age or required ratio remains missing and holds the row. Age means differential-correction age, not elapsed age of the solution.",
      "No receiver driver, positioning solver, RINEX/RTCM correction, live GNSS stream or physical action was executed. A row meeting declared policy is still unadmitted and cannot authorize navigation.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function validateHeader(document: GnssSolutionDocument): void {
  const lines = document.text.split(/\r?\n/).map((line) => line.trim())
  const expected = document.coordinateFormat === "llh-degrees"
    ? `lat/lon/height=WGS84/${document.heightReference === "orthometric" ? "geodetic" : "ellipsoidal"}`
    : "x/y/z-ecef=WGS84"
  const metadata = lines.filter((line) => /^%\s*\(/.test(line) && /(lat\/lon\/height|x\/y\/z-ecef|e\/n\/u-baseline)=/.test(line))
  if (metadata.length !== 1) fail("The unique RTKLIB frame/height header must match the declared document convention.")
  const metadataBody = metadata[0].replace(/^%\s*\(\s*/, "")
  const frameDeclarations = metadataBody.match(/(?:lat\/lon\/height|x\/y\/z-ecef|e\/n\/u-baseline)=[^,)\s]+/g)
  if (!metadataBody.startsWith(`${expected},`) || frameDeclarations?.length !== 1 || frameDeclarations[0] !== expected) {
    fail("The actual first frame/height header field must exactly match the declared convention without duplicate frame declarations.")
  }
  const columns = lines.filter((line) => /^%\s+(GPST|UTC|JST)\b/.test(line))
  const actual = columns[0]?.replace(/^%\s+/, "").split(/\s+/).join(" ")
  const expectedColumns = `${document.timeScale} ${document.coordinateFormat === "llh-degrees" ? LLH_COLUMNS : XYZ_COLUMNS}`
  if (columns.length !== 1 || actual !== expectedColumns) fail("The unique time-scale and column header must exactly match the supported .pos convention.")
}

function parseRow(document: GnssSolutionDocument, line: string, lineNumber: number, policy: GnssSolutionRequest["policy"]): GnssRow {
  const row: GnssRow = {
    id: `${document.id}:line:${lineNumber}`, documentId: document.id, lineNumber, rawLineDigest: `sha256:${sha256(line)}`,
    time: null, position: null, quality: { code: null, label: null, satellites: null, correctionAgeSeconds: null, ratio: null },
    covariance: { axisOrder: document.coordinateFormat === "llh-degrees" ? "ENU" : "XYZ", reportedSignedRootsM: [], reportedMatrixM2: null, usableMatrixM2: null, status: "UNAVAILABLE", toleranceM2: 0 },
    status: "MALFORMED", partial: true, reasons: [], duplicateOfRowId: null, conflictsWithRowIds: [], sourceObservationIds: union([...document.sourceObservationIds, ...document.conflictsWith]),
  }
  try {
    const fields = line.trim().split(/\s+/)
    if (fields.length !== 15) throw new Error("field-count")
    const clock = calendar(fields[0], fields[1])
    row.time = { calendar: clock, scale: document.timeScale, utcInstant: document.timeScale === "UTC" ? `${clock}Z` : null }
    const numbers = fields.slice(2).map(numberToken)
    const position = numbers.slice(0, 3)
    if (document.coordinateFormat === "llh-degrees") {
      if (position[0] !== null && Math.abs(position[0]) > 90) throw new Error("latitude-range")
      if (position[1] !== null && Math.abs(position[1]) > 180) throw new Error("longitude-range")
      if (position[2] !== null && (position[2] < -12_000 || position[2] > 1e8)) throw new Error("height-range")
    } else if (position.some((value) => value !== null && Math.abs(value) > 1e8)) throw new Error("ecef-range")
    row.position = { format: document.coordinateFormat, values: position, heightReference: document.heightReference }
    const code = numbers[3], satellites = numbers[4], age = numbers[11], ratio = numbers[12]
    if (code !== null && (!Number.isInteger(code) || code < 0 || code > 7)) throw new Error("quality-code")
    if (satellites !== null && (!Number.isInteger(satellites) || satellites < 0 || satellites > 256)) throw new Error("satellite-count")
    if ((age !== null && age < 0) || (ratio !== null && ratio < 0)) throw new Error("negative-age-or-ratio")
    row.quality = { code, label: code === null ? null : QUALITY[code], satellites, correctionAgeSeconds: age, ratio }
    const roots = numbers.slice(5, 11)
    if (roots.slice(0, 3).some((value) => value !== null && (value < 0 || value > 1e6)) || roots.slice(3).some((value) => value !== null && Math.abs(value) > 1e6)) throw new Error("invalid-covariance-roots")
    if (roots.some((value) => value !== null && value !== 0 && value * value === 0)) throw new Error("covariance-square-underflow")
    row.covariance.reportedSignedRootsM = roots
    if (roots.every((value): value is number => value !== null)) {
      const [a, b, c, ab, bc, ca] = roots.map((value, index) => index < 3 ? value * value : Math.sign(value) * value * value)
      const raw = [[a, ab, ca], [ab, b, bc], [ca, bc, c]]
      const matrix = document.coordinateFormat === "llh-degrees" ? [1, 0, 2].map((i) => [1, 0, 2].map((j) => raw[i][j])) : raw
      const tolerance = Math.max(...matrix.flat().map(Math.abs)) * 64 * Number.EPSILON
      row.covariance.reportedMatrixM2 = matrix; row.covariance.toleranceM2 = tolerance
      if (isPsd(matrix, tolerance)) { row.covariance.usableMatrixM2 = matrix; row.covariance.status = "PSD_WITHIN_TOLERANCE" }
      else { row.covariance.status = "INVALID"; row.reasons.push("reported-covariance-not-positive-semidefinite") }
    }
    if (position.some((value) => value === null)) row.reasons.push("position-component-unobserved")
    if (code === null || !policy.allowedQualities.includes(code)) row.reasons.push("solution-quality-not-allowed")
    if (satellites === null || satellites < policy.minimumSatellites) row.reasons.push("satellites-insufficient-or-unobserved")
    if (age === null || age > policy.maximumCorrectionAgeSeconds) row.reasons.push("correction-age-exceeded-or-unobserved")
    if (policy.minimumRatio !== null && (ratio === null || ratio < policy.minimumRatio)) row.reasons.push("ambiguity-ratio-insufficient-or-unobserved")
    if (row.covariance.status !== "PSD_WITHIN_TOLERANCE") row.reasons.push("usable-covariance-unavailable")
    if (policy.maximumAxisStdM !== null && roots.slice(0, 3).some((value) => value === null || value > policy.maximumAxisStdM!)) row.reasons.push("axis-standard-deviation-exceeded-or-unobserved")
    if (document.partial) row.reasons.push("partial-source-support")
    if (document.conflictsWith.length) row.reasons.push("unresolved-source-conflict")
    row.reasons = union(row.reasons); row.status = row.reasons.length ? "HELD" : "MEETS_DECLARED_POLICY"; row.partial = row.reasons.length > 0
  } catch (error) {
    row.status = "MALFORMED"; row.partial = true; row.reasons.push(`malformed-row:${error instanceof Error ? error.message : "invalid"}`)
  }
  return row
}

function calendar(date: string, clock: string): string {
  const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(date)
  const time = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?$/.exec(clock)
  if (!match || !time) throw new Error("calendar-format")
  const [, year, month, day] = match, [, hour, minute, second, fraction = ""] = time
  if (+year < 1980 || +year > 2200 || +hour > 23 || +minute > 59 || +second > 59) throw new Error("calendar-range-or-leap-second")
  const check = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute, +second))
  if (check.getUTCFullYear() !== +year || check.getUTCMonth() + 1 !== +month || check.getUTCDate() !== +day) throw new Error("calendar-date")
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${fraction.padEnd(9, "0")}`
}
function numberToken(value: string): number | null {
  if (value === "-") return null
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(value)) throw new Error("numeric-token")
  const result = Number(value)
  if (!Number.isFinite(result) || Math.abs(result) > 1e12) throw new Error("numeric-range")
  if (result === 0 && /[1-9]/.test(value.split(/[Ee]/)[0])) throw new Error("numeric-underflow")
  return Object.is(result, -0) ? 0 : result
}
/** Symmetric Jacobi eigenvalue check; the reported tolerance is an absolute eigenvalue tolerance in m². */
function isPsd(m: number[][], tolerance: number): boolean {
  const scale = Math.max(...m.flat().map(Math.abs))
  if (scale === 0) return true
  const a = m.map((row) => row.map((v) => v / scale))
  for (let iteration = 0; iteration < 48; iteration++) {
    let p = 0, q = 1
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) { p = i; q = j }
    if (Math.abs(a[p][q]) <= Number.EPSILON) break
    const angle = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p])
    const c = Math.cos(angle), s = Math.sin(angle), app = a[p][p], aqq = a[q][q], apq = a[p][q]
    for (let k = 0; k < 3; k++) {
      if (k === p || k === q) continue
      const akp = a[k][p], akq = a[k][q]
      a[k][p] = a[p][k] = c * akp - s * akq
      a[k][q] = a[q][k] = s * akp + c * akq
    }
    a[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq
    a[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq
    a[p][q] = a[q][p] = 0
  }
  return a.every((row, index) => row[index] >= -tolerance / scale)
}

function validate(request: GnssSolutionRequest): void {
  json(request)
  exact(request, ["contract", "tenantId", "assessmentId", "inputObservationIds", "documents", "policy"])
  if (request.contract !== "sensing.gnss-solution.request.v1") fail("Unsupported GNSS solution contract.")
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenant identity.")
  id(request.assessmentId); ids(request.inputObservationIds, false); dense(request.documents, 1, 4)
  const seen = new Set<string>(), sources: string[] = []
  for (const doc of request.documents) {
    exact(doc, ["id", "coordinateFormat", "timeScale", "heightReference", "text", "partial", "conflictsWith", "sourceObservationIds"])
    id(doc.id); if (seen.has(doc.id)) fail("Duplicate document identity."); seen.add(doc.id)
    if (!["llh-degrees", "ecef-m"].includes(doc.coordinateFormat) || !["GPST", "UTC"].includes(doc.timeScale) || typeof doc.partial !== "boolean") fail("Invalid format/time/partial declaration.")
    if (doc.coordinateFormat === "ecef-m" ? doc.heightReference !== "not-applicable" : !["ellipsoidal", "orthometric"].includes(doc.heightReference)) fail("Height convention must match the coordinate format.")
    if (typeof doc.text !== "string" || doc.text.length < 1 || doc.text.length > 48 * 1024 || /[^\x09\x0a\x0d\x20-\x7e]/.test(doc.text) || doc.text.split(/\r?\n/).some((line) => line.length > 1024)) fail("A .pos document must be bounded printable ASCII with lines at most 1024 characters.")
    ids(doc.sourceObservationIds, false); ids(doc.conflictsWith, true); sources.push(...doc.sourceObservationIds, ...doc.conflictsWith)
  }
  exact(request.policy, ["allowedQualities", "minimumSatellites", "maximumCorrectionAgeSeconds", "minimumRatio", "maximumAxisStdM"])
  dense(request.policy.allowedQualities, 1, 7)
  for (const q of request.policy.allowedQualities) if (!Number.isInteger(q) || q < 1 || q > 7) fail("Allowed qualities must be explicit nonzero RTKLIB codes.")
  if (new Set(request.policy.allowedQualities).size !== request.policy.allowedQualities.length) fail("Duplicate allowed quality.")
  boundedNumber(request.policy.minimumSatellites, 0, 256); if (!Number.isInteger(request.policy.minimumSatellites)) fail("Satellite threshold must be integral.")
  boundedNumber(request.policy.maximumCorrectionAgeSeconds, 0, 1e9)
  if (request.policy.minimumRatio !== null) boundedNumber(request.policy.minimumRatio, 0, 1e9)
  if (request.policy.maximumAxisStdM !== null) boundedNumber(request.policy.maximumAxisStdM, 0, 1e6)
  if (canonical(union(sources)) !== canonical([...request.inputObservationIds].sort())) fail("Input identities must equal the exact nested source/conflict union.")
  if (Buffer.byteLength(canonical(request)) > 60 * 1024) fail("GNSS request exceeds 60 KiB.")
}
function id(value: unknown): asserts value is string { if (typeof value !== "string" || !ID.test(value)) fail("Expected bounded identity.") }
function ids(value: unknown, empty: boolean): asserts value is string[] { dense(value, empty ? 0 : 1, 256); for (const v of value as unknown[]) id(v); if (new Set(value as string[]).size !== (value as string[]).length) fail("Duplicate source identity.") }
function exact(value: unknown, keys: string[]): void { if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing object fields.") }
function dense(value: unknown, min: number, max: number): void { if (!Array.isArray(value) || value.length < min || value.length > max || Object.keys(value).length !== value.length || Object.getOwnPropertyNames(value).length !== value.length + 1 || Array.from({ length: value.length }, (_, index) => index).some((index) => !Object.hasOwn(value, index))) fail("Expected bounded dense array.") }
function boundedNumber(value: unknown, min: number, max: number): void { if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("Expected finite bounded number.") }
function union(values: readonly string[]): string[] { return [...new Set(values)].sort() }
function fail(message: string): never { throw new FoundationError("gnss-solution-invalid", message) }
function json(value: unknown): void {
  const seen = new Set<object>(); let nodes = 0
  const visit = (current: unknown, depth: number) => {
    if (++nodes > 4096 || depth > 24) fail("Input exceeds structural bounds.")
    if (current === null || typeof current === "string" || typeof current === "boolean") return
    if (typeof current === "number") { if (!Number.isFinite(current)) fail("Nonfinite JSON value."); return }
    if (!current || typeof current !== "object" || seen.has(current)) fail("Expected acyclic JSON data.")
    if (Object.getOwnPropertySymbols(current).length || Object.getOwnPropertyNames(current).some((key) => !Object.hasOwn(Object.getOwnPropertyDescriptor(current, key)!, "value"))) fail("Accessors or symbols are forbidden.")
    if (Array.isArray(current)) dense(current, 0, 4096)
    else if (Object.getPrototypeOf(current) !== Object.prototype || Object.getOwnPropertyNames(current).length !== Object.keys(current).length) fail("Expected ordinary JSON objects.")
    seen.add(current); for (const item of Object.values(current)) visit(item, depth + 1); seen.delete(current)
  }
  visit(value, 0)
}
