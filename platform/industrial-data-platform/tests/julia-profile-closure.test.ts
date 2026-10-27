import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { assessJuliaProfileClosure, JULIA_PROFILE_FAMILIES, type JuliaProfileClosureRequest, type JuliaSpatialSemantics, type ObservedJuliaClosure } from "../src/scientific/julia-profile-closure"

const digest = (value: Uint8Array | string) => `sha256:${createHash("sha256").update(value).digest("hex")}`
function fixture() {
  const runtime = { juliaVersion: "1.13.2", buildId: "julia-build-test", operatingSystem: "linux" as const, architecture: "x86_64" as const, cpuTarget: "generic", libjuliaDigest: `sha256:${"a".repeat(64)}`, imageDigest: null }
  const worker = { mode: "isolated-julia-process" as const, network: "none" as const, packageResolution: "build-only" as const, startupFile: "disabled" as const, tenantReuse: "forbidden" as const, cancellation: "kill-and-reap" as const }
  const files = new Map<string, Buffer>([
    ["Project.toml", Buffer.from('[deps]\nJSON = "682c06a0-de6a-54ab-a142-c8b1cf79cde6"\n')],
    ["Manifest.toml", Buffer.from('julia_version = "1.13.2"\nmanifest_format = "2.0"\n')],
    ["runtime.json", Buffer.from(JSON.stringify({ contract: "julia.runtime-identity.v1", runtime, worker }))],
    ["source/worker.jl", Buffer.from("# Fixed data-only profile fixture; no execution is performed by this validator.\n")],
    ["native/fixture.bin", Buffer.from([0, 1, 2, 3])],
  ])
  const roles = ["PROJECT", "MANIFEST", "RUNTIME_IDENTITY", "SOURCE", "NATIVE_ARTIFACT"] as const
  const request: JuliaProfileClosureRequest = {
    contract: "julia.profile-closure.request.v1", tenantId: "tenant-a", operationId: "closure-1",
    profileId: "projection.corridor-delay.julia.v1", family: "numerical-dynamics",
    closure: { contract: "julia.profile-closure.v1", id: "local-test-closure", runtime, worker,
      files: [...files].map(([id, bytes], index) => ({ id, role: roles[index], digest: digest(bytes), byteLength: bytes.byteLength })),
      limits: { inputBytes: 65536, outputBytes: 1048576, timeoutMs: 30000, memoryMiB: 256, maxConcurrency: 1 } },
    inputObservationIds: ["source-1"], source: { partial: false, conflictsWith: [] }, spatial: null, synthetic: null,
  }
  const observed: ObservedJuliaClosure = { runtime: structuredClone(runtime), worker: structuredClone(worker), readFile: file => files.get(file.id) ?? null }
  return { request, observed, files }
}
function spatial(): JuliaSpatialSemantics {
  return { operation: "REORDER_ONLY", source: { axes: ["latitude", "longitude"], angularUnit: "deg", datumRealization: "WGS84-2296", coordinateEpoch: null, heightReference: "ELLIPSOIDAL", verticalDatum: null }, target: { axes: ["longitude", "latitude"], angularUnit: "deg", datumRealization: "WGS84-2296", coordinateEpoch: null, heightReference: "ELLIPSOIDAL", verticalDatum: null }, height: { value: null, unit: "m", sourceObservationId: null }, transformId: null, gridDigest: null, uncertainty: "DECLARED_INPUT_ONLY" }
}

test("closure bytes and observed platform match without granting runtime or scientific authority", () => {
  const { request, observed } = fixture(), copy = structuredClone(request)
  const result = assessJuliaProfileClosure(request, observed)
  assert.equal(result.status, "CLOSURE_MATCHED"); assert.ok(result.fileChecks.every(file => file.status === "MATCHED"))
  assert.equal(result.hostIdentityMatched, true); assert.deepEqual(request, copy)
  for (const key of ["authoritative", "executionAuthorized", "runtimeExecutionPerformed", "nativeConformanceEstablished", "physicalModelQualified", "deploymentQualified", "retainedSourceCustodyEstablished"] as const) assert.equal(result[key], false)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.requestDigest, `sha256:${hashCanonical(request)}`)
})

test("missing closures, changed Project/Manifest/source/native bytes and changed CPU identities stay held", () => {
  const absent = fixture(); const missing = assessJuliaProfileClosure(absent.request)
  assert.equal(missing.status, "HELD"); assert.ok(missing.reasons.includes("runtime-closure-unavailable"))
  for (const name of ["Project.toml", "Manifest.toml", "source/worker.jl", "native/fixture.bin"]) {
    const f = fixture(); f.files.set(name, Buffer.from("substituted"))
    const result = assessJuliaProfileClosure(f.request, f.observed)
    assert.equal(result.status, "HELD"); assert.equal(result.fileChecks.find(file => file.id === name)!.status, "MISMATCH")
  }
  const platform = fixture(); platform.observed.runtime.cpuTarget = "skylake"
  assert.equal(assessJuliaProfileClosure(platform.request, platform.observed).status, "HELD")
  for (const alias of ["native", "host", "auto"]) { const moving = fixture(); moving.request.closure.runtime.cpuTarget = alias; assert.throws(() => assessJuliaProfileClosure(moving.request, moving.observed), /moving host alias/) }
  const missingRole = fixture(); missingRole.request.closure.files = missingRole.request.closure.files.filter(file => file.role !== "MANIFEST")
  assert.ok(assessJuliaProfileClosure(missingRole.request, missingRole.observed).reasons.includes("missing-closure-role:MANIFEST"))
})

test("a callback cannot retroactively replace the request snapshot or its source partiality", () => {
  const f = fixture(), originalDigest = `sha256:${hashCanonical(f.request)}`
  f.observed.readFile = file => {
    f.request.source.partial = true; f.request.closure.runtime.cpuTarget = "skylake"
    return f.files.get(file.id) ?? null
  }
  const result = assessJuliaProfileClosure(f.request, f.observed)
  assert.equal(result.status, "CLOSURE_MATCHED"); assert.equal(result.source.partial, false)
  assert.equal(result.requestDigest, originalDigest)
})

test("runtime identity JSON and callback bytes retain strict size and ambiguity boundaries", () => {
  const f = fixture(); const bytes = Buffer.from('{"contract":"julia.runtime-identity.v1","contract":"other","runtime":{},"worker":{}}')
  f.files.set("runtime.json", bytes)
  const declared = f.request.closure.files.find(file => file.role === "RUNTIME_IDENTITY")!
  declared.byteLength = bytes.byteLength; declared.digest = digest(bytes)
  assert.throws(() => assessJuliaProfileClosure(f.request, f.observed), /unambiguous/)
  const large = fixture(); large.request.closure.files.find(file => file.role === "RUNTIME_IDENTITY")!.byteLength = 16_385
  assert.throws(() => assessJuliaProfileClosure(large.request, large.observed), /16 KiB/)
  const overrun = fixture(); overrun.observed.readFile = () => new Uint8Array(8 * 1024 * 1024 + 1)
  assert.throws(() => assessJuliaProfileClosure(overrun.request, overrun.observed), /inspection budget/)
})

test("every workload family is distinct, and proposed providers do not become installed by matching metadata", () => {
  assert.equal(Object.keys(JULIA_PROFILE_FAMILIES).length, 10)
  for (const [profileId, declaration] of Object.entries(JULIA_PROFILE_FAMILIES)) {
    const f = fixture(); f.request.profileId = profileId as JuliaProfileClosureRequest["profileId"]; f.request.family = declaration.family
    if (["spatial-reference", "raster-vector", "spatial-estimation", "remote-sensing"].includes(declaration.family)) f.request.spatial = spatial()
    if (declaration.family === "synthetic-field") f.request.synthetic = { origin: "SYNTHETIC", initialFieldDigest: `sha256:${"b".repeat(64)}`, dimensions: [8,8], boundary: "CLAMP", radii: [1,2], effects: [0.1,0.2], iterations: 20, normalization: "GLOBAL_MINUS_ONE_ONE_EACH_STEP", physicalTimePerStepS: null }
    const result = assessJuliaProfileClosure(f.request, f.observed)
    assert.equal(result.status, "CLOSURE_MATCHED", profileId); assert.equal(result.nativeConformanceEstablished, false)
    f.request.family = declaration.family === "optimization" ? "reporting" : "optimization"
    assert.throws(() => assessJuliaProfileClosure(f.request, f.observed), /family differ/)
  }
})

test("axis order is explicit and unknown height is preserved rather than inserted as zero", () => {
  const f = fixture(); f.request.profileId = "spatial.coordinates.explicit.v1"; f.request.family = "spatial-reference"; f.request.spatial = spatial()
  assert.equal(assessJuliaProfileClosure(f.request, f.observed).status, "CLOSURE_MATCHED")
  f.request.spatial.target.axes.push("height")
  const unknown = assessJuliaProfileClosure(f.request, f.observed)
  assert.equal(unknown.status, "HELD"); assert.equal(unknown.spatial!.height.value, null); assert.ok(unknown.reasons.includes("height-unobserved-no-zero-fill"))
  f.request.spatial.height = { value: 0, unit: "m", sourceObservationId: "source-1" }
  const zero = assessJuliaProfileClosure(f.request, f.observed)
  assert.equal(zero.status, "CLOSURE_MATCHED"); assert.equal(zero.spatial!.height.value, 0)
  f.request.spatial.source.axes = ["latitude", "latitude"]
  assert.throws(() => assessJuliaProfileClosure(f.request, f.observed), /axis convention/)
})

test("moving datum aliases, unknown coordinate epochs and absent vertical grids cannot authorize a conversion", () => {
  const f = fixture(); f.request.profileId = "spatial.coordinates.explicit.v1"; f.request.family = "spatial-reference"; f.request.spatial = spatial()
  const mutable = f.request.spatial as unknown as { source: { datumRealization: string } }
  mutable.source.datumRealization = "WGS84Latest"
  assert.throws(() => assessJuliaProfileClosure(f.request, f.observed), /concrete supported/)
  f.request.spatial = spatial(); f.request.spatial.operation = "DATUM_TRANSFORM"; f.request.spatial.target.datumRealization = "WGS84-1762"
  f.request.spatial.target.heightReference = "ORTHOMETRIC"; f.request.spatial.target.verticalDatum = "declared-vertical-datum"
  const held = assessJuliaProfileClosure(f.request, f.observed)
  for (const reason of ["transformation-identity-unknown", "coordinate-epoch-required-for-datum-transform", "vertical-conversion-grid-unavailable"]) assert.ok(held.reasons.includes(reason))
  f.request.spatial.gridDigest = `sha256:${"c".repeat(64)}`
  assert.ok(assessJuliaProfileClosure(f.request, f.observed).reasons.includes("datum-grid-not-in-declared-closure"))
})

test("synthetic patterns retain boundary/iteration origin and cannot claim physical time or estimation", () => {
  const f = fixture(); f.request.profileId = "synthetic.pattern-field.v1"; f.request.family = "synthetic-field"
  assert.throws(() => assessJuliaProfileClosure(f.request, f.observed), /retained initial field/)
  f.request.synthetic = { origin: "SYNTHETIC", initialFieldDigest: `sha256:${"b".repeat(64)}`, dimensions: [8,8], boundary: "ZERO", radii: [1], effects: [0.1], iterations: 4, normalization: "GLOBAL_MINUS_ONE_ONE_EACH_STEP", physicalTimePerStepS: null }
  const result = assessJuliaProfileClosure(f.request, f.observed)
  assert.equal(result.synthetic!.origin, "SYNTHETIC"); assert.equal(result.physicalModelQualified, false)
  ;(f.request.synthetic as unknown as { physicalTimePerStepS: number }).physicalTimePerStepS = 1
  assert.throws(() => assessJuliaProfileClosure(f.request, f.observed), /physical-time/)
  f.request.synthetic.physicalTimePerStepS = null; f.request.synthetic.dimensions = [256,256]; f.request.synthetic.radii = [1,2]; f.request.synthetic.effects = [0.1,0.1]; f.request.synthetic.iterations = 1000
  assert.throws(() => assessJuliaProfileClosure(f.request, f.observed), /work exceeds/)
})

test("source partiality/conflicts, unbounded or executable fields and warm tenant reuse are explicit refusals", () => {
  const f = fixture(); f.request.source.partial = true
  assert.equal(assessJuliaProfileClosure(f.request, f.observed).status, "CLOSURE_MATCHED")
  f.request.profileId = "optimization.bounded.v1"; f.request.family = "optimization"
  assert.ok(assessJuliaProfileClosure(f.request, f.observed).reasons.includes("partial-input-policy-not-qualified"))
  f.request.source.conflictsWith = ["conflict-1"]
  assert.ok(assessJuliaProfileClosure(f.request, f.observed).reasons.includes("unresolved-source-conflicts"))
  const reused = fixture(); (reused.request.closure.worker as unknown as { tenantReuse: string }).tenantReuse = "shared"
  assert.throws(() => assessJuliaProfileClosure(reused.request, reused.observed), /disposable/)
  const pathEscape = fixture(); pathEscape.request.closure.files[0].id = "../../Project.toml"
  assert.throws(() => assessJuliaProfileClosure(pathEscape.request, pathEscape.observed), /relative artifact/)
  const extra = fixture(); Object.assign(extra.request, { juliaExpression: "run(`curl attacker`)" })
  assert.throws(() => assessJuliaProfileClosure(extra.request, extra.observed), /exact profile/)
  const sparse = fixture(); delete sparse.request.inputObservationIds[0]
  assert.throws(() => assessJuliaProfileClosure(sparse.request, sparse.observed), /dense|holes/)
  const getter = fixture(); let reads = 0; Object.defineProperty(getter.request.source, "partial", { enumerable: true, get: () => { reads++; return false } })
  assert.throws(() => assessJuliaProfileClosure(getter.request, getter.observed), /accessors/); assert.equal(reads, 0)
})

test("jlrs mode requires its separate locked Rust and JlrsCore closure, not a supervisor embedding flag", () => {
  const f = fixture(); f.request.closure.worker.mode = "disposable-jlrs-process"; f.observed.worker.mode = "disposable-jlrs-process"
  f.files.set("runtime.json", Buffer.from(JSON.stringify({ contract: "julia.runtime-identity.v1", runtime: f.request.closure.runtime, worker: f.request.closure.worker })))
  const runtimeFile = f.request.closure.files.find(file => file.role === "RUNTIME_IDENTITY")!
  runtimeFile.byteLength = f.files.get("runtime.json")!.byteLength; runtimeFile.digest = digest(f.files.get("runtime.json")!)
  const result = assessJuliaProfileClosure(f.request, f.observed)
  for (const role of ["RUST_LOCK", "JLRS_CORE_PROJECT", "JLRS_CORE_MANIFEST"]) assert.ok(result.reasons.includes(`missing-closure-role:${role}`))
  assert.equal(result.executionAuthorized, false)
})

test("actual retained Orphic Project/Manifest/corridor source bytes can be checked without invoking Julia", () => {
  const f = fixture(), directory = path.resolve("julia")
  for (const [id, name] of [["Project.toml","Project.toml"],["Manifest.toml","Manifest.toml"],["source/worker.jl","corridor_delay.jl"]]) {
    const bytes = fs.readFileSync(path.join(directory, name)); f.files.set(id, bytes)
    const file = f.request.closure.files.find(file => file.id === id)!
    file.digest = digest(bytes); file.byteLength = bytes.byteLength
  }
  const result = assessJuliaProfileClosure(f.request, f.observed)
  assert.equal(result.status, "CLOSURE_MATCHED"); assert.equal(result.runtimeExecutionPerformed, false)
  assert.equal(result.fileChecks.find(file => file.id === "Manifest.toml")!.observedDigest, digest(fs.readFileSync(path.join(directory,"Manifest.toml"))))
})
