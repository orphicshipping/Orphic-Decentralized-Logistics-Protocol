import { FoundationError, canonical, hashCanonical, sha256 } from "../foundation/canonical"
import { parseStrictJson } from "../pilot/strict-json"

/** Closure preflight only. This module never launches Julia, resolves packages or grants execution. */
export const JULIA_PROFILE_FAMILIES = {
  "projection.corridor-delay.julia.v1": { family: "numerical-dynamics", acceptsPartial: true, implementation: "EXISTING_ONE_SHOT_PROVIDER" },
  "optimization.bounded.v1": { family: "optimization", acceptsPartial: false, implementation: "PROPOSED_PROVIDER" },
  "spatial.coordinates.explicit.v1": { family: "spatial-reference", acceptsPartial: true, implementation: "PROPOSED_PROVIDER" },
  "spatial.io.bounded.v1": { family: "raster-vector", acceptsPartial: true, implementation: "PROPOSED_PROVIDER" },
  "spatial.geostatistics.local.v1": { family: "spatial-estimation", acceptsPartial: false, implementation: "PROPOSED_PROVIDER" },
  "sensing.indices.bounded.v1": { family: "remote-sensing", acceptsPartial: true, implementation: "PROPOSED_PROVIDER" },
  "synthetic.pattern-field.v1": { family: "synthetic-field", acceptsPartial: false, implementation: "EXPERIMENTAL_SYNTHETIC_PROFILE" },
  "routing.matrix.optimization.v1": { family: "fleet-routing", acceptsPartial: false, implementation: "PROPOSED_PROVIDER" },
  "report.retained-values.v1": { family: "reporting", acceptsPartial: true, implementation: "PROPOSED_PROVIDER" },
  "developer.analysis.v1": { family: "developer-analysis", acceptsPartial: true, implementation: "TRUSTED_TOOLING_ONLY" },
} as const

export type JuliaProfileId = keyof typeof JULIA_PROFILE_FAMILIES
export type JuliaFamily = typeof JULIA_PROFILE_FAMILIES[JuliaProfileId]["family"]
export type JuliaRuntimeIdentity = {
  juliaVersion: string; buildId: string; operatingSystem: "linux"; architecture: "x86_64" | "aarch64";
  cpuTarget: string; libjuliaDigest: string; imageDigest: string | null
}
export type JuliaWorkerPolicy = {
  mode: "isolated-julia-process" | "disposable-jlrs-process";
  network: "none"; packageResolution: "build-only"; startupFile: "disabled";
  tenantReuse: "forbidden"; cancellation: "kill-and-reap"
}
export type JuliaClosureFile = {
  id: string; role: "PROJECT" | "MANIFEST" | "RUNTIME_IDENTITY" | "SOURCE" | "NATIVE_ARTIFACT" | "DATUM_GRID" | "RUST_LOCK" | "JLRS_CORE_PROJECT" | "JLRS_CORE_MANIFEST";
  digest: string; byteLength: number
}
export type JuliaClosureDeclaration = {
  contract: "julia.profile-closure.v1"; id: string; runtime: JuliaRuntimeIdentity; worker: JuliaWorkerPolicy;
  files: JuliaClosureFile[]; limits: { inputBytes: number; outputBytes: number; timeoutMs: number; memoryMiB: number; maxConcurrency: 1 }
}
type CoordinateBasis = {
  axes: ("latitude" | "longitude" | "height")[]; angularUnit: "deg";
  datumRealization: "WGS84-1762" | "WGS84-2296" | null; coordinateEpoch: number | null;
  heightReference: "ELLIPSOIDAL" | "ORTHOMETRIC" | "UNKNOWN"; verticalDatum: string | null
}
export type JuliaSpatialSemantics = {
  operation: "REORDER_ONLY" | "DATUM_TRANSFORM"; source: CoordinateBasis; target: CoordinateBasis;
  height: { value: number | null; unit: "m"; sourceObservationId: string | null };
  transformId: string | null; gridDigest: string | null; uncertainty: "DECLARED_INPUT_ONLY"
}
export type JuliaSyntheticSemantics = {
  origin: "SYNTHETIC"; initialFieldDigest: string; dimensions: number[];
  boundary: "CLAMP" | "ZERO"; radii: number[]; effects: number[]; iterations: number;
  normalization: "GLOBAL_MINUS_ONE_ONE_EACH_STEP"; physicalTimePerStepS: null
}
export type JuliaProfileClosureRequest = {
  contract: "julia.profile-closure.request.v1"; tenantId: string; operationId: string;
  profileId: JuliaProfileId; family: JuliaFamily; closure: JuliaClosureDeclaration;
  inputObservationIds: string[]; source: { partial: boolean; conflictsWith: string[] };
  spatial: JuliaSpatialSemantics | null; synthetic: JuliaSyntheticSemantics | null
}
/** Construct only inside the trusted build/worker adapter. Never accept this argument from request JSON. */
export type ObservedJuliaClosure = {
  runtime: JuliaRuntimeIdentity; worker: JuliaWorkerPolicy;
  readFile: (file: Readonly<JuliaClosureFile>) => Uint8Array | null
}

const HASH = /^sha256:[a-f0-9]{64}$/
const FILE_ROLES = ["PROJECT", "MANIFEST", "RUNTIME_IDENTITY", "SOURCE", "NATIVE_ARTIFACT", "DATUM_GRID", "RUST_LOCK", "JLRS_CORE_PROJECT", "JLRS_CORE_MANIFEST"]
const MAX_FILE = 8 * 1024 * 1024, MAX_TOTAL = 32 * 1024 * 1024

export function assessJuliaProfileClosure(input: unknown, observed: ObservedJuliaClosure | null = null) {
  finiteJson(input)
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > 65_536) fail("The closure request exceeds 64 KiB.")
  const snapshot = structuredClone(input)
  const raw = object(snapshot)
  exact(raw, ["contract", "tenantId", "operationId", "profileId", "family", "closure", "inputObservationIds", "source", "spatial", "synthetic"])
  if (raw.contract !== "julia.profile-closure.request.v1") fail("A supported closure request contract is required.")
  const tenantId = id(raw.tenantId), operationId = id(raw.operationId)
  if (typeof raw.profileId !== "string" || !Object.hasOwn(JULIA_PROFILE_FAMILIES, raw.profileId)) fail("The profile is outside the fixed family allowlist.")
  const profileId = raw.profileId as JuliaProfileId, profile = JULIA_PROFILE_FAMILIES[profileId]
  if (raw.family !== profile.family) fail("The profile and scientific family differ.")
  const inputObservationIds = ids(raw.inputObservationIds, 1, 512)
  const source = object(raw.source); exact(source, ["partial", "conflictsWith"])
  if (typeof source.partial !== "boolean") fail("Source partiality must be explicit.")
  const conflictsWith = ids(source.conflictsWith, 0, 256)
  const declaration = validateDeclaration(raw.closure)
  const reasons: string[] = []
  if (source.partial && !profile.acceptsPartial) reasons.push("partial-input-policy-not-qualified")
  if (conflictsWith.length) reasons.push("unresolved-source-conflicts")
  const required = ["PROJECT", "MANIFEST", "RUNTIME_IDENTITY", "SOURCE"]
  if (declaration.worker.mode === "disposable-jlrs-process") required.push("RUST_LOCK", "JLRS_CORE_PROJECT", "JLRS_CORE_MANIFEST")
  for (const role of required) if (!declaration.files.some(file => file.role === role)) reasons.push(`missing-closure-role:${role}`)
  const spatial = validateSpatial(raw.spatial, profile.family, inputObservationIds, reasons)
  const synthetic = validateSynthetic(raw.synthetic, profile.family)
  if (spatial?.gridDigest && !declaration.files.some(file => file.role === "DATUM_GRID" && file.digest === spatial.gridDigest)) reasons.push("datum-grid-not-in-declared-closure")

  let hostIdentityMatched = false
  if (!observed) reasons.push("runtime-closure-unavailable")
  else {
    finiteJson(observed.runtime); finiteJson(observed.worker)
    validateRuntime(observed.runtime); validateWorker(observed.worker)
    hostIdentityMatched = canonical(observed.runtime) === canonical(declaration.runtime) && canonical(observed.worker) === canonical(declaration.worker)
    if (!hostIdentityMatched) reasons.push("observed-host-identity-or-isolation-differs")
  }
  const checks: { id: string; role: string; expectedDigest: string; observedDigest: string | null; status: "MATCHED" | "MISSING" | "MISMATCH" }[] = []
  let loadedBytes = 0
  for (const file of declaration.files) {
    let bytes: Uint8Array | null = null
    if (observed) {
      const loaded = observed.readFile(Object.freeze({ ...file }))
      if (loaded !== null && !(loaded instanceof Uint8Array)) fail("Closure readers must return bounded bytes or an explicit miss.")
      if (loaded && (loaded.byteLength > MAX_FILE || loadedBytes + loaded.byteLength > MAX_TOTAL)) fail("Observed closure bytes exceed the inspection budget.")
      bytes = loaded ? Buffer.from(loaded) : null
      loadedBytes += bytes?.byteLength ?? 0
    }
    const digest = bytes === null ? null : `sha256:${sha256(Buffer.from(bytes))}`
    const matched = bytes !== null && bytes.byteLength === file.byteLength && digest === file.digest
    checks.push({ id: file.id, role: file.role, expectedDigest: file.digest, observedDigest: digest, status: bytes === null ? "MISSING" : matched ? "MATCHED" : "MISMATCH" })
    if (!matched) reasons.push(`${bytes === null ? "closure-file-unavailable" : "closure-file-mismatch"}:${file.id}`)
    if (matched && file.role === "RUNTIME_IDENTITY") {
      let runtime: unknown
      try { runtime = parseStrictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes!)) } catch { fail("The runtime identity record is not unambiguous UTF-8 JSON.") }
      const record = object(runtime); exact(record, ["contract", "runtime", "worker"])
      if (record.contract !== "julia.runtime-identity.v1" || canonical(record.runtime) !== canonical(declaration.runtime) || canonical(record.worker) !== canonical(declaration.worker)) reasons.push("retained-runtime-record-differs")
    }
  }
  const request = snapshot as JuliaProfileClosureRequest
  const body = {
    contract: "julia.profile-closure.receipt.v1", tenantId, operationId, profileId, family: profile.family,
    implementation: profile.implementation, status: reasons.length ? "HELD" : "CLOSURE_MATCHED",
    requestDigest: `sha256:${hashCanonical(request)}`, closureDigest: `sha256:${hashCanonical(declaration)}`,
    inputObservationIds: [...inputObservationIds], source: { partial: source.partial, conflictsWith },
    hostIdentityMatched, fileChecks: checks, inspectedBytes: loadedBytes, reasons,
    spatial, synthetic, standing: "UNADMITTED", authoritative: false, executionAuthorized: false,
    runtimeExecutionPerformed: false, nativeConformanceEstablished: false, physicalModelQualified: false,
    deploymentQualified: false, retainedSourceCustodyEstablished: false,
    limitations: [
      "This is a byte/identity and declared-semantics preflight, not an executor or package resolver.",
      "The observed argument must come from the trusted host adapter; request-supplied observations are not attestations.",
      "Matching bytes does not prove TOML resolution completeness, native numerical conformance, datum accuracy, dataset rights or an approved operating envelope.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function validateDeclaration(value: unknown): JuliaClosureDeclaration {
  const c = object(value); exact(c, ["contract", "id", "runtime", "worker", "files", "limits"])
  if (c.contract !== "julia.profile-closure.v1") fail("A supported runtime closure declaration is required.")
  id(c.id); validateRuntime(c.runtime); validateWorker(c.worker)
  const files = array(c.files, 0, 64).map(value => {
    const f = object(value); exact(f, ["id", "role", "digest", "byteLength"])
    if (typeof f.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/.test(f.id) || f.id.length > 256 || f.id.split("/").some(part => part === "." || part === "..")) fail("Closure file names must be bounded relative artifact identities.")
    if (typeof f.role !== "string" || !FILE_ROLES.includes(f.role)) fail("Unsupported closure file role.")
    hash(f.digest); integer(f.byteLength, 0, MAX_FILE)
    if (f.role === "RUNTIME_IDENTITY" && (f.byteLength as number) > 16_384) fail("Runtime identity records exceed the 16 KiB metadata bound.")
    if (f.role === "PROJECT" && f.id !== "Project.toml" || f.role === "MANIFEST" && f.id !== "Manifest.toml") fail("The Julia environment must bind its exact Project/Manifest pair.")
    return f as JuliaClosureFile
  })
  if (new Set(files.map(file => file.id)).size !== files.length || files.reduce((sum, file) => sum + file.byteLength, 0) > MAX_TOTAL) fail("Closure files are duplicated or exceed the byte budget.")
  for (const role of FILE_ROLES.filter(role => role !== "SOURCE" && role !== "NATIVE_ARTIFACT" && role !== "DATUM_GRID")) if (files.filter(file => file.role === role).length > 1) fail("Singleton closure roles cannot be ambiguous.")
  const limits = object(c.limits); exact(limits, ["inputBytes", "outputBytes", "timeoutMs", "memoryMiB", "maxConcurrency"])
  integer(limits.inputBytes, 1, 8 * 1024 * 1024); integer(limits.outputBytes, 1, 8 * 1024 * 1024)
  integer(limits.timeoutMs, 1, 300_000); integer(limits.memoryMiB, 16, 4096)
  if (limits.maxConcurrency !== 1) fail("This preflight only supports disposable one-request workers.")
  return c as JuliaClosureDeclaration
}
function validateRuntime(value: unknown): void {
  const r = object(value); exact(r, ["juliaVersion", "buildId", "operatingSystem", "architecture", "cpuTarget", "libjuliaDigest", "imageDigest"])
  if (typeof r.juliaVersion !== "string" || !/^1\.(?:10|11|12|13)\.(?:0|[1-9]\d*)$/.test(r.juliaVersion) || r.operatingSystem !== "linux" || !["x86_64", "aarch64"].includes(r.architecture as string)) fail("The runtime version/platform is outside the declared profile range.")
  id(r.buildId); id(r.cpuTarget)
  if (["native", "host", "auto"].includes(String(r.cpuTarget).toLowerCase())) fail("Use a concrete CPU target or the explicit generic target, never a moving host alias.")
  hash(r.libjuliaDigest); if (r.imageDigest !== null) hash(r.imageDigest)
}
function validateWorker(value: unknown): void {
  const w = object(value); exact(w, ["mode", "network", "packageResolution", "startupFile", "tenantReuse", "cancellation"])
  if (!["isolated-julia-process", "disposable-jlrs-process"].includes(w.mode as string) || w.network !== "none" || w.packageResolution !== "build-only" || w.startupFile !== "disabled" || w.tenantReuse !== "forbidden" || w.cancellation !== "kill-and-reap") fail("Profile execution requires a disposable, no-network worker with controlled startup and hard cancellation.")
}
function validateSpatial(value: unknown, family: JuliaFamily, sources: string[], reasons: string[]): JuliaSpatialSemantics | null {
  const spatialFamilies = ["spatial-reference", "raster-vector", "spatial-estimation", "remote-sensing"]
  if (value === null) { if (spatialFamilies.includes(family)) reasons.push("spatial-semantics-unavailable"); return null }
  if (!spatialFamilies.includes(family)) fail("Spatial semantics cannot relabel an unrelated profile.")
  const s = object(value); exact(s, ["operation", "source", "target", "height", "transformId", "gridDigest", "uncertainty"])
  if (!["REORDER_ONLY", "DATUM_TRANSFORM"].includes(s.operation as string) || s.uncertainty !== "DECLARED_INPUT_ONLY") fail("The spatial operation and uncertainty scope must be explicit.")
  const basis = (value: unknown) => {
    const b = object(value); exact(b, ["axes", "angularUnit", "datumRealization", "coordinateEpoch", "heightReference", "verticalDatum"])
    const axes = array(b.axes, 2, 3)
    if (!(["latitude,longitude", "longitude,latitude", "latitude,longitude,height", "longitude,latitude,height"].includes(axes.join(","))) || b.angularUnit !== "deg") fail("Declare latitude/longitude order and optional height explicitly; no axis convention is inferred.")
    if (b.datumRealization !== null && !["WGS84-1762", "WGS84-2296"].includes(b.datumRealization as string)) fail("Use a concrete supported datum realization, never WGS84Latest or an unspecified WGS84 alias.")
    if (b.coordinateEpoch !== null && (typeof b.coordinateEpoch !== "number" || b.coordinateEpoch < 1900 || b.coordinateEpoch > 2200)) fail("Coordinate epoch must be an explicit supported decimal year or null.")
    if (!["ELLIPSOIDAL", "ORTHOMETRIC", "UNKNOWN"].includes(b.heightReference as string)) fail("Unknown and declared vertical references must remain distinct.")
    if (b.verticalDatum !== null) id(b.verticalDatum)
    return b as CoordinateBasis
  }
  const from = basis(s.source), to = basis(s.target), height = object(s.height); exact(height, ["value", "unit", "sourceObservationId"])
  if (height.unit !== "m" || height.value !== null && (typeof height.value !== "number" || !Number.isFinite(height.value))) fail("Height must be finite metres or explicitly unknown.")
  if (height.sourceObservationId !== null && !sources.includes(id(height.sourceObservationId))) fail("A height observation must be included in the exact input source set.")
  if (height.value !== null && height.sourceObservationId === null) reasons.push("height-source-unavailable")
  if (to.axes.length === 3 && height.value === null) reasons.push("height-unobserved-no-zero-fill")
  if (to.axes.length === 3 && (from.heightReference === "UNKNOWN" || to.heightReference === "UNKNOWN")) reasons.push("height-reference-unknown")
  if ((from.heightReference === "ORTHOMETRIC" && from.verticalDatum === null) || (to.heightReference === "ORTHOMETRIC" && to.verticalDatum === null)) reasons.push("vertical-datum-unknown")
  if (s.transformId !== null) id(s.transformId)
  if (s.gridDigest !== null) hash(s.gridDigest)
  if (from.datumRealization === null || to.datumRealization === null) reasons.push("datum-realization-unknown")
  if (s.operation === "REORDER_ONLY" && (from.datumRealization !== to.datumRealization || from.coordinateEpoch !== to.coordinateEpoch || from.heightReference !== to.heightReference || from.verticalDatum !== to.verticalDatum)) reasons.push("axis-reorder-cannot-change-datum-epoch-or-height-reference")
  if (s.operation === "DATUM_TRANSFORM") {
    if (s.transformId === null) reasons.push("transformation-identity-unknown")
    if (from.coordinateEpoch === null || to.coordinateEpoch === null) reasons.push("coordinate-epoch-required-for-datum-transform")
    if ((from.heightReference !== to.heightReference || from.verticalDatum !== to.verticalDatum) && s.gridDigest === null) reasons.push("vertical-conversion-grid-unavailable")
  } else if (s.transformId !== null || s.gridDigest !== null) fail("A reorder-only profile cannot claim a datum or grid transformation.")
  return structuredClone(s) as JuliaSpatialSemantics
}
function validateSynthetic(value: unknown, family: JuliaFamily): JuliaSyntheticSemantics | null {
  if (value === null) { if (family === "synthetic-field") fail("A synthetic field needs its retained initial field and exact iteration semantics."); return null }
  if (family !== "synthetic-field") fail("Synthetic pattern generation cannot be relabeled as estimation, measurement or another family.")
  const s = object(value); exact(s, ["origin", "initialFieldDigest", "dimensions", "boundary", "radii", "effects", "iterations", "normalization", "physicalTimePerStepS"])
  if (s.origin !== "SYNTHETIC" || !["CLAMP", "ZERO"].includes(s.boundary as string) || s.normalization !== "GLOBAL_MINUS_ONE_ONE_EACH_STEP" || s.physicalTimePerStepS !== null) fail("This is an iteration-based synthetic field, not a calibrated physical-time model.")
  hash(s.initialFieldDigest); const dimensions = array(s.dimensions, 1, 2).map(value => integer(value, 1, 256))
  const radii = array(s.radii, 1, 8).map(value => integer(value, 0, 64)), effects = array(s.effects, 1, 8)
  if (effects.length !== radii.length || effects.some(value => typeof value !== "number" || Math.abs(value) > 1)) fail("Synthetic radii/effects must have the same bounded order.")
  const iterations = integer(s.iterations, 0, 1000)
  if (dimensions.reduce((a, b) => a * b, 1) * Math.max(1, iterations) * radii.length > 64_000_000) fail("Synthetic cell/pattern/iteration work exceeds its explicit bound.")
  return structuredClone(s) as JuliaSyntheticSemantics
}

function object(value: unknown): Record<string, unknown> { if (value === null || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Expected a plain JSON object."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]) { if (Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) fail("Object members differ from the exact profile contract.") }
function id(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(value)) fail("Expected a bounded identity."); return value }
function hash(value: unknown): string { if (typeof value !== "string" || !HASH.test(value)) fail("Expected a lowercase SHA-256 content identity."); return value }
function array(value: unknown, minimum: number, maximum: number): unknown[] { if (!Array.isArray(value) || value.length < minimum || value.length > maximum) fail("Collection exceeds its declared bounds."); return value }
function integer(value: unknown, minimum: number, maximum: number): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) fail("Expected a bounded integer."); return value }
function ids(value: unknown, minimum: number, maximum: number): string[] { const result = array(value, minimum, maximum).map(id); if (new Set(result).size !== result.length) fail("Source identities must be unique."); return result }
function fail(message: string): never { throw new FoundationError("julia-profile-closure", message) }
function finiteJson(value: unknown, state = { nodes: 0 }, depth = 0): void {
  if (++state.nodes > 20_000 || depth > 20) fail("Profile JSON exceeds structural limits.")
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length > 4096 || Reflect.ownKeys(value).length !== value.length + 1) fail("Profile arrays must be bounded and dense.")
    for (let i = 0; i < value.length; i++) { const property = Object.getOwnPropertyDescriptor(value, String(i)); if (!property || !("value" in property) || !property.enumerable) fail("Profile array accessors/holes are not JSON."); finiteJson(property.value, state, depth + 1) }
    return
  }
  if (typeof value === "object") {
    const item = object(value); if (Reflect.ownKeys(item).length !== Object.keys(item).length) fail("Hidden/symbol profile members are not JSON.")
    for (const key of Object.keys(item)) { const property = Object.getOwnPropertyDescriptor(item, key)!; if (!("value" in property)) fail("Profile accessors are not JSON."); finiteJson(property.value, state, depth + 1) }
    return
  }
  fail("Profile fields must contain finite JSON only.")
}
