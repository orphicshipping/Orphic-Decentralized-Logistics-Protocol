import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { GUARDIAN_FILES, guardianSha256, readGuardianFile, verifyGuardianBytes, verifyGuardianContext } from "../scripts/julia-guardian-context.mjs"
import { assertGuardianBuildOrder, GUARDIAN_SOURCE_LABEL, prepareJuliaGuardianContext, validateGuardianImage } from "../src/pilot/julia-guardian-build"
import { BUILT_IMAGE_NAMES, BUILT_IMAGE_TARGETS, RELEASE_IMAGE_NAMES } from "../src/pilot/release-image-map"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"

const imageId = `sha256:${"a".repeat(64)}`, commit = "b".repeat(40)
const completedBuild = { reference: "idp-pilot-worker-node:unit-fixture", attempt: 1 }
function binary() {
  // Structural ELF fixture only: never executable application/guardian code.
  const bytes = Buffer.alloc(256)
  bytes.set([127, 69, 76, 70, 2, 1]); bytes.writeUInt16LE(3, 16); bytes.writeUInt16LE(62, 18)
  bytes.writeBigUInt64LE(BigInt(64), 32); bytes.writeUInt16LE(56, 54); bytes.writeUInt16LE(1, 56)
  bytes.writeUInt32LE(3, 64); bytes.writeBigUInt64LE(BigInt(128), 72)
  const interpreter = Buffer.from("/lib64/ld-linux-x86-64.so.2\0"); bytes.writeBigUInt64LE(BigInt(interpreter.length), 96); interpreter.copy(bytes, 128)
  return bytes
}
function fixture() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-guardian-fixture-")), root = path.join(parent, "source"), workspace = path.join(parent, "work")
  fs.mkdirSync(path.join(root, "native"), { recursive: true }); fs.mkdirSync(path.join(root, "deploy/pilot/workers"), { recursive: true })
  for (const name of ["native/process-guardian.c", "native/build-process-guardian.sh", "deploy/pilot/workers/Dockerfile.node"]) fs.copyFileSync(name, path.join(root, name))
  fs.mkdirSync(workspace, { mode: 0o700 }); fs.mkdirSync(path.join(workspace, "unprepared"))
  const source = fs.readFileSync(path.join(root, "native/process-guardian.c")), buildScript = fs.readFileSync(path.join(root, "native/build-process-guardian.sh")), bytes = binary()
  const manifest = Buffer.from(`${JSON.stringify({ contract: "pilot.process-guardian.v1", sourceSha256: guardianSha256(source), binarySha256: guardianSha256(bytes) })}\n`)
  const image = { Id: imageId, Os: "linux", Architecture: "amd64", Config: { Labels: { [GUARDIAN_SOURCE_LABEL]: commit }, User: "10001:10001", Env: ["PILOT_WORKER_RUNTIME=node"] } }
  const calls: string[][] = [], copied: string[] = []
  let unchanged = 0
  const dependencies = {
    docker: (args: readonly string[]) => { calls.push([...args]); return args[0] === "image" ? JSON.stringify([image]) : "owned-container" },
    copy: (_container: string, from: string, destination: string) => {
      copied.push(from)
      const data = from.endsWith(".manifest.json") ? manifest : from.endsWith("process-guardian.c") ? source : from.endsWith(".sh") ? buildScript : bytes
      fs.writeFileSync(destination, data, { flag: "wx", mode: from.endsWith(".manifest.json") || from.endsWith(".c") ? 0o444 : 0o555 })
    },
    capture: () => ({ root, commit, commonDirectory: root }), unchanged: () => { unchanged++ },
  }
  return { parent, root, workspace, source, buildScript, bytes, manifest, image, calls, copied, dependencies, unchanged: () => unchanged, prepare: () => prepareJuliaGuardianContext(root, commit, imageId, workspace, completedBuild, dependencies), close: () => fs.rmSync(parent, { recursive: true, force: true }) }
}

test("same-source immutable Node selection produces only two byte-identical files and removes its unstarted copy container", () => {
  const f = fixture()
  try {
    const receipt = f.prepare()
    assert.equal(receipt.nodeImageId, imageId); assert.equal(receipt.sourceCommit, commit); assert.equal(receipt.containerExecuted, false)
    assert.equal(receipt.canonicalNodeBuild.reference, completedBuild.reference); assert.equal(receipt.canonicalNodeBuild.successfulAttempt, 1)
    assert.equal(receipt.extractionContainerRemoved, true); assert.equal(f.unchanged(), 1)
    assert.deepEqual(fs.readdirSync(receipt.contextPath).sort(), [...GUARDIAN_FILES].sort())
    assert.deepEqual(fs.readFileSync(path.join(receipt.contextPath, GUARDIAN_FILES[0])), f.bytes)
    assert.deepEqual(fs.readFileSync(path.join(receipt.contextPath, GUARDIAN_FILES[1])), f.manifest)
    assert.equal(receipt.binarySha256, guardianSha256(f.bytes)); assert.equal(receipt.buildScriptSha256, guardianSha256(f.buildScript))
    assert.equal(f.copied.length, 4); assert.equal(f.calls.length, 3)
    assert.equal(f.calls[1][0], "create"); assert.equal(f.calls[1].at(-1), imageId)
    assert.deepEqual(f.calls[2], ["rm", "--force", "--volumes", receipt.extractionContainer])
    assert.equal(f.calls.flat().some(argument => ["run", "exec", "start"].includes(argument)), false)
    assert.equal(fs.readdirSync(f.workspace).some(name => name.startsWith("extract-")), false)
    assert.throws(() => f.prepare(), /fresh/)
  } finally { f.close() }
})

test("mutable, option, zero and malformed selections refuse before any Docker call", () => {
  for (const bad of ["node:latest", "--privileged", "", `sha256:${"0".repeat(64)}`]) {
    const f = fixture()
    try { assert.throws(() => prepareJuliaGuardianContext(f.root, commit, bad, f.workspace, completedBuild, f.dependencies), /exact nonzero/); assert.equal(f.calls.length, 0) } finally { f.close() }
  }
  const f = fixture()
  try { assert.throws(() => prepareJuliaGuardianContext(f.root, "dirty", imageId, f.workspace, completedBuild, f.dependencies), /source commit/); assert.equal(f.calls.length, 0) } finally { f.close() }
  for (const selection of [{ reference: "node:latest", attempt: 1 }, { reference: completedBuild.reference, attempt: 0 }, { reference: completedBuild.reference, attempt: 11 }]) {
    const f = fixture()
    try { assert.throws(() => prepareJuliaGuardianContext(f.root, commit, imageId, f.workspace, selection, f.dependencies), /completed canonical/); assert.equal(f.calls.length, 0) } finally { f.close() }
  }
})

test("source label alone cannot replace exact ID, platform, Node identity and volume checks", () => {
  const f = fixture()
  try {
    const original = f.image
    for (const changed of [null, [], [original, original], [{ ...original, Id: `sha256:${"c".repeat(64)}` }], [{ ...original, Architecture: "arm64" }], [{ ...original, Config: { ...original.Config, Labels: {} } }], [{ ...original, Config: { ...original.Config, Env: [] } }], [{ ...original, Config: { ...original.Config, Volumes: { "/data": {} } } }]]) assert.throws(() => validateGuardianImage(changed, imageId, commit), /mismatched/)
  } finally { f.close() }
})

test("copied source/script/binary/manifest drift and unsafe copied links fail with owned cleanup", () => {
  for (const target of ["source", "build-script", "binary", "manifest", "link"]) {
    const f = fixture(), copy = f.dependencies.copy
    f.dependencies.copy = (container, from, destination) => {
      copy(container, from, destination)
      if (path.basename(destination) === target) { fs.chmodSync(destination, 0o600); fs.appendFileSync(destination, "changed") }
      if (target === "link" && path.basename(destination) === "binary") { fs.unlinkSync(destination); fs.symlinkSync(path.join(f.root, "native/process-guardian.c"), destination) }
    }
    try {
      assert.throws(() => f.prepare(), /differs|manifest|ordinary|ELF/)
      assert.equal(f.calls.at(-1)?.[0], "rm"); assert.equal(f.calls.at(-1)?.includes("--volumes"), true)
      assert.equal(fs.existsSync(path.join(f.workspace, "qualified")), false)
      assert.equal(fs.readdirSync(f.workspace).some(name => name.startsWith("extract-")), false)
    } finally { f.close() }
  }
})

test("dirty/changed source, nonprivate workspaces and copy interruption refuse without publishing a context", () => {
  for (const kind of ["dirty", "changed", "workspace", "copy"]) {
    const f = fixture()
    if (kind === "dirty") f.dependencies.capture = () => { throw new Error("dirty source") }
    if (kind === "changed") f.dependencies.unchanged = () => { throw new Error("changed source") }
    if (kind === "workspace") fs.chmodSync(f.workspace, 0o755)
    if (kind === "copy") f.dependencies.copy = () => { throw new Error("copy interruption") }
    try {
      assert.throws(() => f.prepare(), /dirty|changed|private|copy/)
      assert.equal(fs.existsSync(path.join(f.workspace, "qualified")), false)
      assert.equal(fs.existsSync(path.join(f.workspace, "receipt.json")), false)
      if (["changed", "copy"].includes(kind)) assert.equal(f.calls.at(-1)?.[0], "rm")
    } finally { f.close() }
  }
})

test("the build-side verifier refuses foreign/malformed ELF, digest/manifest changes, extra/link/large/writable context files", () => {
  const f = fixture()
  try {
    const receipt = f.prepare(), dir = receipt.contextPath, executable = path.join(dir, GUARDIAN_FILES[0])
    for (const mutate of [(b: Buffer) => { b[0] = 0 }, (b: Buffer) => b.writeUInt16LE(183, 18), (b: Buffer) => b.writeBigUInt64LE(BigInt(999999), 32), (b: Buffer) => { b[128] = 0 }]) {
      const changed = Buffer.from(f.bytes); mutate(changed)
      const manifest = Buffer.from(`${JSON.stringify({ contract: "pilot.process-guardian.v1", sourceSha256: guardianSha256(f.source), binarySha256: guardianSha256(changed) })}\n`)
      assert.throws(() => verifyGuardianBytes(changed, manifest, f.source, guardianSha256(changed)), /ELF/)
    }
    assert.throws(() => verifyGuardianContext(dir, path.join(f.root, "native/process-guardian.c"), "f".repeat(64)), /differs/)
    const extra = path.join(dir, "extra"); fs.writeFileSync(extra, "x"); assert.throws(() => verifyGuardianContext(dir, path.join(f.root, "native/process-guardian.c"), receipt.binarySha256), /exactly two/); fs.unlinkSync(extra)
    fs.chmodSync(executable, 0o777); assert.throws(() => readGuardianFile(executable, 1024 * 1024), /Unsafe/); fs.chmodSync(executable, 0o555)
    const link = path.join(f.parent, "hardlink"); fs.linkSync(executable, link); assert.throws(() => readGuardianFile(executable, 1024 * 1024), /Unsafe/); fs.unlinkSync(link)
    assert.throws(() => readGuardianFile(executable, 4), /Unsafe/)
    assert.throws(() => readGuardianFile("/dev/null", 4096), /ordinary/)
    fs.unlinkSync(executable); fs.symlinkSync(path.join(f.root, "native/process-guardian.c"), executable)
    assert.throws(() => verifyGuardianContext(dir, path.join(f.root, "native/process-guardian.c"), receipt.binarySha256), /ordinary/)
  } finally { f.close() }
})

test("canonical service ordering, bootstrap replacement and complete-lock critical custody sources stay explicit", () => {
  const services = BUILT_IMAGE_NAMES.map(role => BUILT_IMAGE_TARGETS[role].service)
  assertGuardianBuildOrder(services)
  for (const bad of [services.filter(service => service !== "worker-node"), [...services, "worker-node"], ["kernel-julia", "worker-node"]]) assert.throws(() => assertGuardianBuildOrder(bad), /before Julia/)
  const actual = execFileSync(process.execPath, ["--import", "tsx", "scripts/release-build-plan.ts", "services"], { encoding: "utf8" }).split("\n")
  assert.deepEqual([...actual].sort(), [...services].sort(), "Build reordering must retain every canonical service exactly once.")
  assertGuardianBuildOrder(actual)
  assert.deepEqual(actual.slice(0, 3), ["app", "worker-node", "kernel-julia"], "Build the large Julia runtime immediately after its guardian dependency.")
  for (const name of ["scripts/prepare-julia-guardian-context.ts", "src/pilot/julia-guardian-build.ts", "scripts/julia-guardian-context.mjs", "deploy/pilot/services/bounded-image-copy.py"]) assert.ok((RELEASE_CONFIGURATION_FILES as readonly string[]).includes(`platform/industrial-data-platform/${name}`))
  const builder = fs.readFileSync("scripts/build-pilot-images.sh", "utf8"), dockerfile = fs.readFileSync("deploy/pilot/workers/Dockerfile.julia", "utf8")
  assert.match(builder, /export PILOT_JULIA_GUARDIAN_CONTEXT="\$\{julia_guardian_work\}\/unprepared"/)
  assert.match(builder, /prepare-julia-guardian-context\.ts "\$\{PILOT_BUILD_SOURCE_COMMIT\}" "\$\{node_guardian_image\}"/)
  assert.match(builder, /trap 'rm -rf -- "\$\{julia_guardian_work\}"' EXIT/)
  assert.doesNotMatch(dockerfile, /FROM \$\{RUST_IMAGE\}/)
  assert.match(dockerfile, /--mount=from=guardian_payload,source=\/,target=\/guardian,ro/)
  assert.match(dockerfile, /julia-guardian-context\.mjs \/guardian \/context\/native\/process-guardian\.c/)
})

test("the complete v3 lock retains actual guardian custody source digests and refuses each missing dependency", () => {
  const files = Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(name => [name, guardianSha256(fs.readFileSync(path.resolve("../..", name)))]))
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((name, index) => [name, `sha256:${(index + 1).toString(16).padStart(64, "0")}`]))
  const input = { release: "guardian-unit", commit, images, configurationFiles: files }
  const lock = createCompleteReleaseLock(input)
  assert.equal(lock.contract, "pilot.image-lock.v3"); assert.equal(Object.keys(lock.services).length, 28); assert.equal(Object.keys(lock.images).length, 11)
  for (const name of RELEASE_CONFIGURATION_FILES.slice(-4)) {
    assert.equal(lock.configuration.files[name], guardianSha256(fs.readFileSync(path.resolve("../..", name))))
    const missing = { ...files }; delete missing[name]
    assert.throws(() => createCompleteReleaseLock({ ...input, configurationFiles: missing }), /critical configuration/)
  }
})

test("inactive raw Compose callers need no guardian selector and its existing fallback cannot qualify a Julia build", () => {
  const compose = fs.readFileSync("deploy/pilot/compose.yml", "utf8")
  const fallback = /guardian_payload: "\$\{PILOT_JULIA_GUARDIAN_CONTEXT:-([^}]+)\}"/.exec(compose)?.[1]
  assert.equal(fallback, "./workers")
  assert.doesNotMatch(compose, /PILOT_JULIA_GUARDIAN_(?:CONTEXT|SHA256):\?/)
  const directory = path.resolve("deploy/pilot", fallback!)
  assert.equal(fs.statSync(directory).isDirectory(), true)
  for (const digest of ["unprepared", "a".repeat(64)]) assert.throws(() => verifyGuardianContext(directory, "native/process-guardian.c", digest), /exactly two/)
  // Canonical builds still overwrite caller selectors before the first Compose
  // call, and only their successful Node extraction supplies the final digest.
  const builder = fs.readFileSync("scripts/build-pilot-images.sh", "utf8")
  assert.ok(builder.indexOf('export PILOT_JULIA_GUARDIAN_CONTEXT="${julia_guardian_work}/unprepared"') < builder.indexOf('docker compose -f "${compose_file}" build'))
  assert.match(builder, /export PILOT_JULIA_GUARDIAN_SHA256=unprepared/)
})
