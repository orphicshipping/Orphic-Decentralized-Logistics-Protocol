import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type SpectralIndexName = "NDVI" | "NDWI" | "NBR"
export type SpectralBandName = "G" | "R" | "N" | "S2"
export type SpectralRange = { lower: number; upper: number }
export type SpectralBand = {
  bandId: string
  wavelengthNm: SpectralRange
  supportId: string
  observedAt: string
  unit: "reflectance-0-1"
  reflectance: SpectralRange | null
  quality: "clear" | "cloud" | "shadow" | "saturated" | "missing"
  partial: boolean
  calibrationDigest: string
  sourceObservationIds: string[]
}
export type SpectralIndicesRequest = {
  contract: "sensing.spectral-indices.request.v1"
  tenantId: string
  assessmentId: string
  frame: string
  capturedAt: string
  inputObservationIds: string[]
  indices: SpectralIndexName[]
  minimumDenominator: number
  samples: {
    id: string
    supportId: string
    sourceObservationIds: string[]
    bands: Partial<Record<SpectralBandName, SpectralBand>>
  }[]
}
export type SpectralIndicesReceipt = {
  contract: "sensing.spectral-indices.receipt.v1"
  tenantId: string
  assessmentId: string
  frame: string
  capturedAt: string
  inputDigest: string
  definitions: { index: SpectralIndexName; formula: string; bands: SpectralBandName[] }[]
  minimumDenominator: number
  samples: {
    id: string
    supportId: string
    indices: {
      index: SpectralIndexName
      range: SpectralRange | null
      status: "COMPUTED" | "PARTIAL" | "UNAVAILABLE"
      reasons: string[]
      calibrationDigests: string[]
      sourceObservationIds: string[]
    }[]
    partial: boolean
    sourceObservationIds: string[]
  }[]
  coverage: { basis: "requested-samples-only"; completeIndexCount: number; partialIndexCount: number; unavailableIndexCount: number; isPartial: boolean; areaCoverageFraction: null }
  sourceObservationIds: string[]
  uncertaintyMethod: "monotone-rectangular-reflectance-bounds"
  limitations: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  contentDigest: string
}

const DEFINITIONS: Record<SpectralIndexName, { formula: string; bands: [SpectralBandName, SpectralBandName] }> = {
  NDVI: { formula: "(N-R)/(N+R)", bands: ["N", "R"] },
  NDWI: { formula: "(G-N)/(G+N)", bands: ["G", "N"] },
  NBR: { formula: "(N-S2)/(N+S2)", bands: ["N", "S2"] },
}
// Frozen declared channel policy matching catalogue ranges, not a sensor spectral-response certification.
const WAVELENGTHS: Record<SpectralBandName, SpectralRange> = {
  G: { lower: 510, upper: 600 }, R: { lower: 620, upper: 690 },
  N: { lower: 760, upper: 900 }, S2: { lower: 2080, upper: 2350 },
}

/** Explicit normalized-difference formulas only. Nothing is downloaded, evaluated or inferred from a sensor label. */
export function assessSpectralIndices(request: SpectralIndicesRequest): SpectralIndicesReceipt {
  validate(request)
  const samples: SpectralIndicesReceipt["samples"] = request.samples.map((sample) => {
    const results: SpectralIndicesReceipt["samples"][number]["indices"] = request.indices.map((index) => {
      const definition = DEFINITIONS[index]
      const reasons: string[] = []
      const bands = definition.bands.map((name) => {
        const band = sample.bands[name]
        if (!band) reasons.push(`band-absent:${name}`)
        else if (band.quality !== "clear") reasons.push(`band-${band.quality}:${name}`)
        else if (band.reflectance === null) reasons.push(`reflectance-unobserved:${name}`)
        return band
      })
      const sourceObservationIds = union([...sample.sourceObservationIds, ...bands.flatMap((band) => band?.sourceObservationIds ?? [])])
      const calibrationDigests = union(bands.flatMap((band) => band ? [band.calibrationDigest] : []))
      let range: SpectralRange | null = null
      let status: "COMPUTED" | "PARTIAL" | "UNAVAILABLE" = "UNAVAILABLE"
      if (reasons.length === 0) {
        const x = bands[0]!.reflectance!, y = bands[1]!.reflectance!
        if (x.lower + y.lower <= request.minimumDenominator) reasons.push("denominator-not-separated-from-zero")
        else {
          // For nonnegative x,y, (x-y)/(x+y) increases in x and decreases in y.
          range = { lower: (x.lower - y.upper) / (x.lower + y.upper), upper: (x.upper - y.lower) / (x.upper + y.lower) }
          if (!Number.isFinite(range.lower) || !Number.isFinite(range.upper) || range.lower > range.upper) fail("Index computation produced invalid finite bounds.")
          status = bands.some((band) => band!.partial) ? "PARTIAL" : "COMPUTED"
          if (status === "PARTIAL") reasons.push("partial-band-support")
        }
      }
      return { index, range, status, reasons, calibrationDigests, sourceObservationIds }
    })
    return { id: sample.id, supportId: sample.supportId, indices: results, partial: results.some((result) => result.status !== "COMPUTED"), sourceObservationIds: union([...sample.sourceObservationIds, ...Object.values(sample.bands).flatMap((band) => band!.sourceObservationIds)]) }
  })
  const results = samples.flatMap((sample) => sample.indices)
  const body: Omit<SpectralIndicesReceipt, "contentDigest"> = {
    contract: "sensing.spectral-indices.receipt.v1", tenantId: request.tenantId, assessmentId: request.assessmentId,
    frame: request.frame, capturedAt: request.capturedAt, inputDigest: `sha256:${hashCanonical(request)}`,
    definitions: request.indices.map((index) => ({ index, formula: DEFINITIONS[index].formula, bands: [...DEFINITIONS[index].bands] })),
    minimumDenominator: request.minimumDenominator, samples,
    coverage: { basis: "requested-samples-only", completeIndexCount: results.filter((result) => result.status === "COMPUTED").length, partialIndexCount: results.filter((result) => result.status === "PARTIAL").length, unavailableIndexCount: results.filter((result) => result.status === "UNAVAILABLE").length, isPartial: samples.some((sample) => sample.partial), areaCoverageFraction: null },
    sourceObservationIds: union(request.inputObservationIds), uncertaintyMethod: "monotone-rectangular-reflectance-bounds",
    limitations: [
      "Reflectance, quality masks, wavelength ranges, support/time binding and calibration digests are declared claims; no sensor file or calibration artifact was loaded or independently verified.",
      "Inputs must already be calibrated, co-registered 0–1 reflectance on identical declared support and acquisition time. Raw DN, radiance, cloud/shadow/saturation and unqualified band resampling are not repaired here.",
      "Intervals conservatively enclose the supplied rectangular band bounds. They are not confidence intervals or covariance propagation, and do not estimate missing atmospheric, calibration or spectral-response uncertainty.",
      "NDWI means the green/NIR McFeeters form, not a NIR/SWIR moisture index. Index thresholds do not certify water extent, vegetation health, burn severity, route access or operational safety.",
      "Results cover requested samples only. No spatial fill, temporal interpolation, pixel-area estimate, sensor-platform certification, scene classification, formula evaluation or learned completion occurred.",
      "Arithmetic uses binary64; tiny rounding errors remain possible. Bounds are deterministic analytical projections, not formally outward-rounded interval arithmetic.",
    ],
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function validate(value: unknown): asserts value is SpectralIndicesRequest {
  json(value)
  const request = exact(value, ["contract", "tenantId", "assessmentId", "frame", "capturedAt", "inputObservationIds", "indices", "minimumDenominator", "samples"])
  if (request.contract !== "sensing.spectral-indices.request.v1") fail("Unsupported spectral request contract.")
  if (typeof request.tenantId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(request.tenantId)) fail("Invalid tenant.")
  id(request.assessmentId); id(request.frame); instant(request.capturedAt)
  sources(request.inputObservationIds, false)
  array(request.indices, 1, 3)
  if ((request.indices as unknown[]).some((index) => typeof index !== "string" || !Object.hasOwn(DEFINITIONS, index)) || new Set(request.indices as string[]).size !== (request.indices as string[]).length) fail("Indices must be a unique explicit NDVI, NDWI or NBR allowlist.")
  finite(request.minimumDenominator, 1e-12, 0.1)
  array(request.samples, 1, 32)
  const used = new Set<string>(), sampleIds = new Set<string>()
  for (const raw of request.samples as unknown[]) {
    const sample = exact(raw, ["id", "supportId", "sourceObservationIds", "bands"])
    id(sample.id); id(sample.supportId); sources(sample.sourceObservationIds, false)
    if (sampleIds.has(sample.id as string)) fail("Duplicate sample identity.")
    sampleIds.add(sample.id as string)
    for (const source of sample.sourceObservationIds as string[]) used.add(source)
    const bands = object(sample.bands)
    if (Object.keys(bands).some((name) => !Object.hasOwn(WAVELENGTHS, name))) fail("Unknown spectral band key.")
    const bandIds = new Set<string>()
    for (const [name, rawBand] of Object.entries(bands)) {
      const band = exact(rawBand, ["bandId", "wavelengthNm", "supportId", "observedAt", "unit", "reflectance", "quality", "partial", "calibrationDigest", "sourceObservationIds"])
      id(band.bandId); id(band.supportId); instant(band.observedAt)
      if (bandIds.has(band.bandId as string)) fail("A physical band cannot masquerade as multiple spectral channels.")
      bandIds.add(band.bandId as string)
      if (band.supportId !== sample.supportId || band.observedAt !== request.capturedAt) fail("Band support or acquisition time differs from the declared co-registration.")
      if (band.unit !== "reflectance-0-1") fail("Only already-calibrated dimensionless 0–1 reflectance is supported.")
      const wavelength = interval(band.wavelengthNm, 0, 10000)
      const expected = WAVELENGTHS[name as SpectralBandName]
      if (wavelength.lower < expected.lower || wavelength.upper > expected.upper || wavelength.lower === wavelength.upper) fail("Declared wavelength support does not fit the selected channel.")
      if (typeof band.quality !== "string" || !["clear", "cloud", "shadow", "saturated", "missing"].includes(band.quality) || typeof band.partial !== "boolean") fail("Invalid quality or partiality flag.")
      if (band.reflectance !== null) interval(band.reflectance, 0, 1)
      if (band.quality === "missing" && band.reflectance !== null) fail("A missing band cannot carry observed reflectance.")
      if (typeof band.calibrationDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(band.calibrationDigest)) fail("Calibration identity requires a SHA-256 digest.")
      sources(band.sourceObservationIds, false)
      for (const source of band.sourceObservationIds as string[]) used.add(source)
    }
  }
  if (canonical(union(used)) !== canonical(union(request.inputObservationIds as string[]))) fail("Input lineage must equal the exact union of sample and band source references.")
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("Spectral request exceeds 60 KiB.")
}

function union(values: Iterable<string>): string[] { return [...new Set(values)].sort() }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Expected a plain object.")
  return value as Record<string, unknown>
}
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  const record = object(value)
  if (Object.keys(record).length !== keys.length || keys.some((key) => !Object.hasOwn(record, key))) fail("Unexpected or absent fields.")
  return record
}
function array(value: unknown, min: number, max: number): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail("Expected a bounded array.")
}
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Expected a bounded identifier.")
}
function sources(value: unknown, empty: boolean): asserts value is string[] {
  array(value, empty ? 0 : 1, 256)
  for (const source of value) id(source)
  if (new Set(value).size !== value.length) fail("Duplicate source references.")
}
function finite(value: unknown, min: number, max: number): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("Number is outside its finite declared domain.")
}
function interval(value: unknown, min: number, max: number): SpectralRange {
  const range = exact(value, ["lower", "upper"])
  finite(range.lower, min, max); finite(range.upper, min, max)
  if (range.lower > range.upper) fail("Interval bounds are inverted.")
  return { lower: range.lower, upper: range.upper }
}
function instant(value: unknown): void {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Expected an exact UTC millisecond timestamp.")
}
function json(value: unknown): void {
  let count = 0
  const active = new Set<object>()
  const visit = (item: unknown, depth: number): void => {
    if (++count > 8192 || depth > 20) fail("Spectral JSON exceeds structural bounds.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Nonfinite JSON number."); return }
    if (typeof item === "string") { if (item.length > 4096) fail("Oversized JSON text."); return }
    if (typeof item !== "object" || !item || active.has(item)) fail("Only acyclic JSON data is accepted.")
    if (Object.getOwnPropertySymbols(item).length || Object.values(Object.getOwnPropertyDescriptors(item)).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail("Symbols and accessors are not accepted.")
    if (Array.isArray(item)) {
      if (Object.keys(item).length !== item.length || Object.keys(item).some((key, index) => key !== String(index))) fail("Arrays must be dense and unextended.")
    } else if (![Object.prototype, null].includes(Object.getPrototypeOf(item)) || Object.values(Object.getOwnPropertyDescriptors(item)).some((descriptor) => !descriptor.enumerable)) fail("Objects must contain enumerable plain data.")
    active.add(item)
    for (const child of Object.values(item)) visit(child, depth + 1)
    active.delete(item)
  }
  visit(value, 0)
}
function fail(message: string): never { throw new FoundationError("spectral-indices-invalid", message) }
