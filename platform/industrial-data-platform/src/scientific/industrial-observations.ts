import { FoundationError, hashCanonical, sha256 } from "../foundation/canonical"

/** Original read-only contracts; these do not load donor executables or control hardware. */
export const INDUSTRIAL_OBSERVATION_TRANSFORMATIONS = {
  "industrial.recorded-machine": { version: "industrial.recorded-machine.v1", entrypoint: "src/scientific/industrial-observations.ts", inputSchema: "industrial.recorded-machine.request.v1", outputSchema: "industrial.recorded-machine.receipt.v1" },
  "industrial.thermal-support": { version: "industrial.thermal-support.v1", entrypoint: "src/scientific/industrial-observations.ts", inputSchema: "industrial.thermal-support.request.v1", outputSchema: "industrial.thermal-support.receipt.v1" },
  "industrial.segmented-ewma": { version: "industrial.segmented-ewma.v1", entrypoint: "src/scientific/industrial-observations.ts", inputSchema: "industrial.segmented-ewma.request.v1", outputSchema: "industrial.segmented-ewma.receipt.v1" },
} as const

type Obj = Record<string, unknown>
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const HEADER = "sampleS\tarrivalS\tchannel\tunit\tvalue\tuncertaintyBound\tcalibrationId"
function fail(message: string): never { throw new FoundationError("industrial-observations-invalid", message) }

export function executeIndustrialObservations(payload: unknown) {
  inspect(payload)
  const r = object(structuredClone(payload))
  const declaration = Object.values(INDUSTRIAL_OBSERVATION_TRANSFORMATIONS).find((x) => x.inputSchema === r.contract)
  if (!declaration) fail("Unsupported industrial observation contract.")
  id(r.tenantId); id(r.operationId)
  const inputIds = ids(r.inputObservationIds), source = object(r.source)
  exact(source, ["sourceObservationIds", "conflictsWith", "partial"])
  const sources = ids(source.sourceObservationIds), conflicts = ids(source.conflictsWith, true)
  if (typeof source.partial !== "boolean") fail("Source partiality must be explicit.")
  if (JSON.stringify([...inputIds].sort()) !== JSON.stringify(union([...sources, ...conflicts]))) fail("Input identities must equal the complete source/conflict union.")
  const common = ["contract", "tenantId", "operationId", "inputObservationIds", "source"]
  let result: Obj
  let resultPartial = false
  switch (r.contract) {
    case "industrial.recorded-machine.request.v1": {
      exact(r, [...common, "assetId", "instrumentId", "clock", "text"])
      id(r.assetId); id(r.instrumentId); id(r.clock)
      if (typeof r.text !== "string" || Buffer.byteLength(r.text) > 65_536 || /[^\x09\x0A\x0D\x20-\x7E]/.test(r.text)) fail("Recorded export must be bounded ASCII text.")
      const lines = r.text.split(/\r?\n/)
      if (lines.shift() !== HEADER) fail("Exact recorded-machine v1 TSV header required.")
      if (lines.at(-1) === "") lines.pop() // One optional terminal newline; blank data rows remain malformed.
      if (!lines.length || lines.length > 128) fail("One to 128 recorded rows required.")
      const rows = lines.map((raw, i) => {
        const base = { line: i + 2, rawLineDigest: `sha256:${sha256(raw)}`, status: "MALFORMED", partial: true, reasons: [] as string[], sampleS: null as number | null, arrivalS: null as number | null, channel: null as string | null, unit: null as string | null, value: null as number | null, uncertaintyBound: null as number | null, calibrationId: null as string | null }
        const fields = raw.split("\t")
        try {
          if (fields.length !== 7) fail("field-count")
          base.sampleS = token(fields[0]); base.arrivalS = token(fields[1])
          if (base.sampleS === null || base.arrivalS === null || base.arrivalS < base.sampleS) fail("invalid-sample-arrival")
          base.channel = id(fields[2]); base.unit = id(fields[3]); base.value = token(fields[4]); base.uncertaintyBound = token(fields[5])
          if (base.uncertaintyBound !== null && base.uncertaintyBound < 0) fail("negative-uncertainty")
          base.calibrationId = fields[6] === "NA" ? null : id(fields[6])
          if (base.value === null) base.reasons.push("value-unobserved")
          if (base.uncertaintyBound === null) base.reasons.push("uncertainty-bound-unobserved")
          if (base.calibrationId === null) base.reasons.push("calibration-unidentified")
          base.status = base.reasons.length ? "HELD" : "PARSED_DECLARATION"
          base.partial = base.reasons.length > 0
        } catch (e) {
          if (!(e instanceof FoundationError)) throw e
          base.reasons.push(e.message)
        }
        return base
      })
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        if (row.status === "MALFORMED") continue
        for (let j = 0; j < i; j++) {
          const prior = rows[j]
          if (prior.status === "MALFORMED" || row.channel !== prior.channel || row.sampleS !== prior.sampleS) continue
          const same = ["unit", "value", "uncertaintyBound", "calibrationId"].every((key) => row[key as keyof typeof row] === prior[key as keyof typeof prior])
          if (!same) for (const item of [row, prior]) { item.status = "HELD"; item.partial = true; item.reasons.push("same-channel-time-conflict") }
        }
      }
      resultPartial = rows.some((row) => row.partial)
      result = { assetId: r.assetId, instrumentId: r.instrumentId, clock: r.clock, sourceTextDigest: `sha256:${sha256(r.text)}`, format: "recorded-machine.tsv.v1", rawSourceRetention: "REQUIRED_IN_EXISTING_INTAKE", rows, rowCount: rows.length, hardwareConnection: "UNVERIFIED", calibrationVerified: false, continuousCoverageEstablished: false }
      break
    }
    case "industrial.thermal-support.request.v1": {
      exact(r, [...common, "assetId", "clock", "bandC", "inspections"])
      id(r.assetId); id(r.clock); const band = pair(r.bandC)
      const inspections = list(r.inspections, 1, 128), seen = new Set<string>()
      const rows = inspections.map((v) => {
        const x = object(v)
        exact(x, ["id", "kind", "sourceObservationId", "instrumentId", "procedureId", "sampleIntervalS", "temperatureC", "uncertaintyBoundC", "calibration"])
        const key = id(x.id); if (seen.has(key)) fail("Duplicate inspection identity."); seen.add(key)
        id(x.instrumentId); id(x.procedureId)
        if (!sources.includes(id(x.sourceObservationId))) fail("Inspection must cite a declared source.")
        if (x.kind !== "contact-temperature" && x.kind !== "opaque-radiometric" && x.kind !== "palette-image") fail("Unknown thermal evidence kind.")
        const interval = pair(x.sampleIntervalS), temperature = nullable(x.temperatureC), uncertainty = nullable(x.uncertaintyBoundC)
        if (uncertainty !== null && uncertainty < 0) fail("Temperature uncertainty bound must be nonnegative.")
        if (temperature !== null && (temperature < -273.15 || temperature > 10_000)) fail("Temperature outside bounded Celsius domain.")
        const reasons: string[] = []
        let calibration: Obj | null = null
        if (x.calibration !== null) {
          calibration = object(x.calibration); exact(calibration, ["id", "instrumentId", "unit", "validIntervalS"])
          id(calibration.id); id(calibration.instrumentId)
          if (calibration.unit !== "Cel") fail("Only explicitly Celsius calibration declarations supported.")
          const validity = pair(calibration.validIntervalS)
          if (validity[0] === validity[1]) fail("Calibration validity must be a nonempty half-open interval.")
          if (calibration.instrumentId !== x.instrumentId) reasons.push("calibration-instrument-mismatch")
          if (interval[0] < validity[0] || interval[1] >= validity[1]) reasons.push("outside-half-open-calibration-validity")
        } else reasons.push("calibration-unidentified")
        let support = "UNAVAILABLE", bounds: number[] | null = null
        if (x.kind !== "contact-temperature") {
          if (temperature !== null || uncertainty !== null) fail("Opaque radiometric/palette evidence cannot supply temperature measurements.")
          support = "UNSUPPORTED_IMAGE"; reasons.push("image-is-not-temperature-measurement")
        } else if (temperature === null || uncertainty === null) reasons.push("temperature-or-uncertainty-unobserved")
        else {
          bounds = [temperature - uncertainty, temperature + uncertainty]
          bounds.forEach(finite)
          support = bounds[0] >= band[0] && bounds[1] <= band[1] ? "WITHIN_DECLARED_BAND" : bounds[1] < band[0] || bounds[0] > band[1] ? "OUTSIDE_DECLARED_BAND" : "STRADDLES_DECLARED_BAND"
          if (support !== "WITHIN_DECLARED_BAND") reasons.push("temperature-support-does-not-fit-band")
        }
        return { ...x, calibration, support, temperatureBoundsC: bounds, status: reasons.length || source.partial || conflicts.length ? "HELD" : "MEETS_DECLARED_POINT_POLICY", reasons }
      })
      resultPartial = rows.some((row) => row.status === "HELD")
      result = { assetId: r.assetId, clock: r.clock, bandC: band, rows, continuousComplianceEstablished: false, uncertaintyInterpretation: "CALLER_DECLARED_BOUND_NOT_STANDARD_DEVIATION", calibrationVerified: false, disposition: "INSPECTION_SUPPORT_ONLY" }
      break
    }
    case "industrial.segmented-ewma.request.v1": {
      exact(r, [...common, "clock", "unit", "lambda", "initialValue", "maximumGapS", "samples"])
      id(r.clock); id(r.unit)
      const lambda = finite(r.lambda), initial = finite(r.initialValue), maximumGap = finite(r.maximumGapS)
      if (lambda < 0.001 || lambda > 1 || maximumGap <= 0) fail("Lambda must be [0.001,1] and maximum gap positive.")
      const samples = list(r.samples, 1, 128), seen = new Set<string>()
      let z = initial, lastTime: number | null = null, lastAccepted: number | null = null, segment = 0
      const rows = samples.map((v) => {
        const x = object(v); exact(x, ["id", "timeS", "value", "sourceObservationId", "conflicted"])
        const key = id(x.id); if (seen.has(key)) fail("Duplicate sample identity."); seen.add(key)
        if (!sources.includes(id(x.sourceObservationId)) || typeof x.conflicted !== "boolean") fail("Samples require source linkage and explicit conflict flag.")
        const time = finite(x.timeS), value = nullable(x.value)
        if (lastTime !== null && time <= lastTime) fail("Sample times must be strictly increasing; sort/reconciliation is not implicit.")
        const gap = lastAccepted !== null && time - lastAccepted > maximumGap
        lastTime = time
        if (value === null || x.conflicted) {
          z = initial; lastAccepted = null; segment++
          return { ...x, ewma: null, segment, reset: true, reason: value === null ? "missing-value-break" : "conflicting-value-break" }
        }
        if (gap) { z = initial; segment++ }
        z = finite(product(lambda, value) + product(1 - lambda, z))
        lastAccepted = time
        return { ...x, ewma: z, segment, reset: gap, reason: gap ? "maximum-gap-break" : null }
      })
      resultPartial = rows.some((row) => row.reset || row.ewma === null)
      result = { clock: r.clock, unit: r.unit, lambda, initialValue: initial, maximumGapS: maximumGap, rows, uncertainty: null, controlLimits: null, falseAlarmProbability: null, temporalInterpolationApplied: false, calibrationEstablished: false }
      break
    }
    default: fail("Unsupported contract.")
  }
  const body = {
    contract: declaration.outputSchema, methodVersion: declaration.version, tenantId: r.tenantId, operationId: r.operationId,
    inputDigest: `sha256:${hashCanonical(r)}`, result, sourceObservationIds: union(inputIds),
    partial: source.partial || conflicts.length > 0 || resultPartial,
    conflictsWith: conflicts, standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["Source references require resolution through the existing retained-intake and compute admission path; this pure function does not verify retention or rights.", "Parsed calibration, uncertainty and procedure context are declarations, not independent physical qualification. No hardware, actuation, continuous coverage, fault attribution or operational acceptance is established.", "EWMA is a bounded sample-index indicator reset across unknown, conflicted or excessive-gap support. No standard deviations, independence, control limits, risk probabilities or missing values are invented.", "Raw recorded text and opaque radiometric evidence must remain in existing immutable object storage; hashes in this receipt are not a second evidence store."],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function object(x: unknown): Obj { if (!x || typeof x !== "object" || Array.isArray(x)) fail("Expected object."); return x as Obj }
function exact(x: Obj, keys: string[]) { if (Object.keys(x).sort().join("|") !== [...keys].sort().join("|")) fail("Unexpected or missing fields.") }
function finite(x: unknown): number { if (typeof x !== "number" || !Number.isFinite(x) || Math.abs(x) > 1e12) fail("Finite number in bounded domain required."); return x }
function nullable(x: unknown): number | null { return x === null ? null : finite(x) }
function id(x: unknown): string { if (typeof x !== "string" || !ID.test(x)) fail("Invalid identity/unit."); return x }
function list(x: unknown, min: number, max: number): unknown[] { if (!Array.isArray(x) || x.length < min || x.length > max) fail("Array outside contract bounds."); return x }
function ids(x: unknown, empty = false): string[] { const result = list(x, empty ? 0 : 1, 128).map(id); if (new Set(result).size !== result.length) fail("Duplicate reference."); return result }
function pair(x: unknown): [number, number] { const a = list(x, 2, 2).map(finite); if (a[0] > a[1]) fail("Reversed interval."); return [a[0], a[1]] }
function token(x: string) {
  if (x === "NA") return null
  if (!NUMBER.test(x)) fail("invalid-number-token")
  const value = finite(Number(x))
  if (value === 0 && /[1-9]/.test(x.split(/[eE]/)[0])) fail("number-token-underflow")
  return value
}
function product(left: number, right: number): number {
  const value = left * right
  if (value === 0 && left !== 0 && right !== 0) fail("Nonzero EWMA product underflow would manufacture a zero contribution.")
  return finite(value)
}
function union(x: string[]) { return [...new Set(x)].sort() }
function inspect(x: unknown, depth = 0): void {
  if (depth > 12) fail("Payload too deep.")
  if (x === null || typeof x === "boolean") return
  if (typeof x === "string") { if (Buffer.byteLength(x) > 65_536) fail("String too large."); return }
  if (typeof x === "number") { if (!Number.isFinite(x)) fail("Nonfinite JSON."); return }
  if (!x || typeof x !== "object") fail("Finite plain JSON required.")
  if (Array.isArray(x)) {
    if (x.length > 128 || Reflect.ownKeys(x).length !== x.length + 1) fail("Dense bounded array required.")
    for (let i = 0; i < x.length; i++) { const d = Object.getOwnPropertyDescriptor(x, String(i)); if (!d || !("value" in d)) fail("Array getters/holes refused."); inspect(d.value, depth + 1) }
  } else {
    if (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null) fail("Plain object required.")
    if (Reflect.ownKeys(x).length > 32) fail("Object too large.")
    for (const key of Reflect.ownKeys(x)) { const d = Object.getOwnPropertyDescriptor(x, key)!; if (typeof key !== "string" || !d.enumerable || !("value" in d)) fail("Hidden/accessor metadata refused."); inspect(d.value, depth + 1) }
  }
}
