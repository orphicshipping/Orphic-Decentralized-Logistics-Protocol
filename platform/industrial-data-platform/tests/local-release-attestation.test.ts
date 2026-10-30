import { SCALE_SCHEMA_TABLE_COUNT } from "../src/scaling/schema-inventory"
import { SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash, generateKeyPairSync, sign } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { canonical } from "../src/foundation/canonical"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"
import { RELEASE_IMAGE_NAMES, RELEASE_SERVICES } from "../src/pilot/release-image-map"
import { generateLocalReleaseKey, localReleasePublicKeyFingerprint, readLocalReleaseBytes, sealLocalRelease, verifyLocalRelease, type LocalReleaseInputs, type LocalReleaseRoots, type LocalEngineeringProfile } from "../src/pilot/local-release-attestation"
import { CORRIDOR_STEPS } from "../src/pilot/corridor-workflow"
import { corridorReleaseFixture } from "./fixtures/corridor-release"
import { acquisitionReleaseFixture } from "./fixtures/acquisition-release"
import { computeRecoveryFixture } from "./fixtures/compute-result-recovery"
import { alertRecoveryFixture } from "./fixtures/alert-recovery"
import { JULIA_DEPOT_OMISSIONS, JULIA_DOCKERFILE_FRONTEND, JULIA_RUNTIME_SOURCE, JULIA_VENDOR_OMISSIONS } from "../scripts/julia-runtime-package.mjs"

const sha = (value: string) => createHash("sha256").update(value).digest("hex")
const now = new Date("2026-10-28T12:00:00.000Z")
/** Unit contract stubs only: these fixtures are never execution evidence. */
function fixture(distinctCounts = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-attestation-unit-")), evidenceRoot = path.join(root, "reports")
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  git("init", "--quiet"); git("config", "user.email", "unit@example.invalid"); git("config", "user.name", "Unit fixture")
  fs.writeFileSync(path.join(root, ".gitignore"), "reports/\nsecrets/\n")
  const configFiles: Record<string, string> = {}
  for (const file of RELEASE_CONFIGURATION_FILES) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), `unit fixture ${file}\n`); configFiles[file] = sha(`unit fixture ${file}\n`) }
  fs.writeFileSync(path.join(root, "method.txt"), "unit-source")
  const producerFiles = ["scripts/rehearse-local-image-stack.ts", "scripts/local-stack-rehearsal/identity-and-tls.mjs", "scripts/local-stack-rehearsal/inspect-storage.mjs", "scripts/local-stack-rehearsal/tsconfig.json", "scripts/local-stack-rehearsal/advanced-methods.ts", "scripts/local-stack-rehearsal/browser-response-capture.ts", "scripts/local-stack-rehearsal/browser-fetch-observer.js", "scripts/local-stack-rehearsal/source-custody.ts", "platform/industrial-data-platform/src/pilot/release-source.ts", "platform/industrial-data-platform/src/pilot/release-artifacts.ts", "platform/industrial-data-platform/src/pilot/local-docker.ts", "scripts/local-stack-rehearsal/backup-recovery.ts", "scripts/local-stack-rehearsal/owned-command.ts", "scripts/local-stack-rehearsal/corridor.ts", "scripts/local-stack-rehearsal/acquisition.ts", "scripts/local-stack-rehearsal/image-alerts.ts", "scripts/local-stack-rehearsal/image-alert-client.mjs"]
  const applicationModules = { operations: "src/pilot/operations-rehearsal.ts", custody: "src/pilot/governed-compute.ts", approvals: "src/pilot/approval.ts", rehearsal: "src/pilot/rehearsal.ts", fixtures: "tests/catalog-public-fixture.ts", corridorFixture: "tests/fixtures/corridor-workflow.ts", acquisitionControl: "src/pilot/acquisition-control.ts", acquisitionPlans: "src/pilot/acquisition-plans.ts", releaseImages: "src/pilot/release-readiness.ts", releaseInventory: "src/pilot/release-inventory.ts", releaseLock: "src/pilot/release-lock-file.ts" }
  const dependencies = ["platform/industrial-data-platform/package.json", "platform/industrial-data-platform/package-lock.json"]
  for (const file of [...producerFiles, ...Object.values(applicationModules).map(file => `platform/industrial-data-platform/${file}`), ...dependencies]) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), "unit producer") }
  git("add", "."); git("commit", "--quiet", "-m", "Unit-only source")
  const commit = git("rev-parse", "HEAD")
  fs.mkdirSync(evidenceRoot); fs.mkdirSync(path.join(root, "secrets"), { mode: 0o700 })
  const key = generateLocalReleaseKey(path.join(root, "secrets", "attestation"), root)
  const privateKey = path.join(root, "secrets", "attestation", "private.pem")
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map(role => [role, `sha256:${sha(role)}`]))
  const lock = createCompleteReleaseLock({ release: "unit-only", commit, images, configurationFiles: configFiles, generatedAt: now.toISOString() })
  const advancedIds = ["adapter.stac.pydantic", "spatial.rtree", "projection.corridor-delay.julia", "cost.volume-breakpoint", "registration.rigid-correlated", "replay.recorded-multimodal"]
  const requiredIds = [...advancedIds, "routing.vehicle-routing", "acquisition.extract-usgs"]
  const profile: LocalEngineeringProfile = { contract: "pilot.local-engineering-requirements.v1", catalog: (distinctCounts ? [...requiredIds, "unit.additional-node-implementation"] : requiredIds).map((id, index) => ({ id, version: CORRIDOR_STEPS.find(stage => stage.id === id)?.version ?? (id === "acquisition.extract-usgs" ? "acquisition.extract-usgs.v1" : "unit.v1"), sourceFile: "method.txt", sourceDigest: sha("unit-source"), runtime: (["python", "rust", "julia", "node", "node", "node"] as const)[index] ?? "node" })), catalogDefinitions: requiredIds.length, recoveryScope: "synthetic-seed" }
  const write = (name: string, value: unknown) => { fs.writeFileSync(path.join(evidenceRoot, name), JSON.stringify(value)); return name }
  const base = { generatedAt: now.toISOString(), sourceCommit: commit, sourceUnchangedAtCompletion: true, result: "passed" }
  const scanReports: LocalReleaseInputs["scanReports"] = {}, scans = []
  for (const role of RELEASE_IMAGE_NAMES) {
    const image = lock.images[role], artifact = lock.artifacts[role]
    const vulnerability = write(`${role}-vuln.json`, { SchemaVersion: 2, ArtifactType: "container_image", ArtifactName: image, Metadata: { ImageID: image, ImageConfig: { os: "linux", architecture: "amd64" }, OS: { Family: artifact.osFamily, Name: artifact.osVersion, EOSL: false } }, Results: [{ Target: "unit", Type: artifact.osFamily, Class: "os-pkgs", Vulnerabilities: [] }] })
    const sbom = write(`${role}-bom.json`, { bomFormat: "CycloneDX", specVersion: "1.6", metadata: { component: { type: "container", name: image, properties: [{ name: "aquasecurity:trivy:ImageID", value: image }] } }, components: [{ type: "library", name: "unit-stub" }] })
    scanReports[image] = { vulnerability, sbom }
    scans.push({ name: role, image, high: 0, critical: 0, vulnerabilityIds: [], coverage: { osResults: 1, languageResults: 0, sbomComponents: 1 }, vulnerabilityReportSha256: sha(fs.readFileSync(path.join(evidenceRoot, vulnerability), "utf8")), sbomSha256: sha(fs.readFileSync(path.join(evidenceRoot, sbom), "utf8")) })
  }
  const lockName = write("lock.json", lock)
  const content = { ...base, contract: "pilot.image-content.v1", images: RELEASE_IMAGE_NAMES.map(role => {
    const row = { name: role, image: lock.images[role] }
    if (role === "gateway") return { ...row, gateway: { contract: "orphic/oauth2-proxy-image-content/v1", imageId: row.image, result: "passed", binarySha256: sha("x"), sourceManifestSha256: sha("x"), buildManifestSha256: sha("x"), cleanup: { verificationContainersRemoved: true, temporaryDirectoryRemoved: true } } }
    if (["object", "metrics", "postgres"].includes(role)) return { ...row, runtime: { contract: "orphic.auxiliary-runtime-image.v1", role, imageId: row.image, result: "passed", sourceProvenanceSha256: sha("x"), cleanup: { ownedContainersRemoved: true, privateDirectoryRemoved: true } } }
    if (role === "redis") return { ...row, version: "Redis server v=7.4.12 unit", sourceReference: lock.artifacts.redis.registryReference }
    return { ...row, forbiddenPathsAbsent: true, requiredFiles: ["unit"], topLevelDigest: sha("unit"), runtimePackageManagersAbsent: true, runtimeShellAbsent: true, sourceBindings: { exactSourceBytes: true, result: "passed", catalogMethods: profile.catalog.filter(item => role === "app" || item.runtime === role).length }, kernelUidReadable: 10002, processGuardian: { sourceBound: true, nativeProbe: "passed" },
      ...(role === "julia" ? { juliaRuntimeBundle: { contract: "pilot.julia-runtime-package.v1", sourceImage: JULIA_RUNTIME_SOURCE, dockerfileFrontend: JULIA_DOCKERFILE_FRONTEND, retainedEntries: 24, retainedLicenses: 4, omittedTrees: [...JULIA_VENDOR_OMISSIONS, ...JULIA_DEPOT_OMISSIONS], runtimeBytesAndLicensesVerified: true } } : {}) }
  }) }
  const runtime = { ...base, contract: "pilot.multi-runtime-image-rehearsal.v1", admission: "UNADMITTED", controls: { network: "none", readOnly: true, noNewPrivileges: true, capabilitiesDropped: "ALL", uid: 10002, supervisorUid: 10001 }, runtimes: (["node", "python", "rust", "julia"] as const).map(role => ({ contract: "pilot.runtime-image-rehearsal.v2", image: lock.images[role], runtime: role, result: "passed", admission: "UNADMITTED", authoritative: false, network: "none", transformationCount: profile.catalog.filter(item => item.runtime === role).length, transformations: profile.catalog.filter(item => item.runtime === role).map(item => ({ transformation: { id: item.id, version: item.version, sourceDigest: item.sourceDigest }, result: "passed", outputDigest: sha("unit") })) })) }
  const job = { contract: "orphic.local-stack-storage-proof.v1", tenantId: "unit-tenant", jobId: "unit-first", attempt: 1, state: "succeeded", imageDigest: lock.images.node, authenticatedDecryption: true, admission: "UNADMITTED", outboxPublications: 1, journalPublications: 1, outputDigest: sha("unit") }
  const checks = ["Actual pinned PostgreSQL/S3 services install the complete implementation catalog with locked runtime identities", "Built control panel reads the complete implementation and capability catalogs through its cookie gateway", "Generated local override preserves production identities, isolated executors and private service ports", "Four supervised executor pairs, outbox, API/reviewer, twin and real session gateway are healthy", "No-cookie forged identity, public OAuth auth endpoint and genuine callback without CSRF custody are refused before code redemption", "Actual gateway rejects a correctly signed wrong-nonce ID token after a valid CSRF and PKCE exchange", "A valid TLS/CSRF/PKCE/nonce callback issues a session that authenticates its immediate API read", "Actual PKCE authorization/callback establishes a Secure HttpOnly host session through trusted local TLS", "Cookie-authenticated writes reject missing/foreign origin and non-JSON content", "Panel retains and reads exact encrypted partial observation with zero, null, interval and conflict lineage", "Browser request executes through real queue, Node supervisor/RPC, isolated executor and encrypted retained result", "Actual panel download reopens the exact result with fresh source and export custody", "Separate reviewer service gates a synthetic exact-action dossier delivery", "Read-only probe verifies AES-GCM bytes, exact result digest and one outbox/journal publication", "Real supervisor/executor interruption recovers through lease expiry and publishes one fenced successful result", "Retrying the same browser request returns its durable idempotent job", "Kernel containers retain no storage/identity credentials and browser responses expose no server-side token headers"].map(label => ({ case: label, result: "passed" }))
  for (const item of profile.catalog.filter(item => advancedIds.includes(item.id))) { checks.push({ case: `Advanced workbench ${item.id}: real receipt selection, profile review/confirmation and supervised ${item.runtime} result`, result: "passed" }); checks.push({ case: `Control-panel fresh export ${item.id}: exact supervised result bytes and new linked read custody`, result: "passed" }) }
  const advancedMethods = profile.catalog.filter(item => advancedIds.includes(item.id)).map(item => ({ id: item.id, runtime: item.runtime, version: item.version, jobId: `unit-${item.id}`, imageDigest: lock.images[item.runtime], admission: "UNADMITTED", outputDigest: sha("output"), workbenchReadReceipt: sha("workbench"), exportReadReceipt: sha("export"), exportSourceReceipt: sha("source") }))
  const serviceIdentities = Object.fromEntries(Object.entries(RELEASE_SERVICES).filter(([service]) => ["app", "reviewer", "twin", "worker-node", "worker-python", "worker-rust", "worker-julia", "kernel-node", "kernel-python", "kernel-rust", "kernel-julia", "outbox", "postgres", "minio", "twin-auth", "twin-auth-session"].includes(service)).map(([service, role]) => [service, { imageId: lock.images[role], running: true, networkMode: service.startsWith("kernel-") ? "none" : "unit" }]))
  const composed = { ...base, contract: "orphic.local-immutable-image-stack-rehearsal.v3", installedSchema: SCALE_SCHEMA_VERSION, sourceCustody: { contract: "orphic.rehearsal-source-custody.v2", application: { commit, root }, harness: { commit }, dependencyManifests: Object.fromEntries(dependencies.map(file => [file, sha("unit producer")])), applicationInputs: Object.fromEntries(Object.entries(applicationModules).map(([kind, file]) => [kind, { file: path.join(root, "platform/industrial-data-platform", file), sha256: sha("unit producer") }])) }, sourceHashes: Object.fromEntries(producerFiles.map(file => [file, sha("unit producer")])), configurationScope: { inspectedProfiles: "all", executionProfiles: ["local-object-storage", "local-inspection"], lockedServiceBindings: Object.keys(RELEASE_SERVICES).length, lockedArtifactRoles: RELEASE_IMAGE_NAMES.length }, advancedMethods, serviceIdentities, imageLock: lock, imageLockSha256: sha(fs.readFileSync(path.join(evidenceRoot, lockName), "utf8")), canonicalReleaseConfiguration: { contract: "pilot.complete-release-configuration.v1", serviceCount: Object.keys(lock.services).length, artifactRoles: 11, internalBuildRoles: 10, physicalImageCount: 11, productionAuthorized: false, resolvedComposeSha256: sha("resolved"), imagesByService: Object.fromEntries(Object.entries(lock.services).map(([service, role]) => [service, lock.images[role]])) }, catalogCount: profile.catalog.length, capabilityDefinitionCount: profile.catalogDefinitions, resolvedComposeSha256: sha("unit"), pageErrors: [], failure: null, cleanup: { composeRemoved: true, privateDirectoryRemoved: true }, checks, checkCount: checks.length, firstJob: job, recoveredJob: { ...job, jobId: "unit-recovered", attempt: 2 } }
  const recovery = { ...base, contract: "pilot.local-recovery-rehearsal.v1", productionQualified: false, syntheticImageBindings: true, encryptedArchiveSha256: sha("unit"), ...Object.fromEntries(["journalHeadPreserved", "authenticationFailureRefused", "tamperedSnapshotRefused", "foreignTenantObjectReadRefused", "completedResultRestored", "readCustodyPreserved", "artifactLineagePreserved", "exactCatalogPreserved", "leastPrivilegeCapabilitiesRestored", "signedApiSourceReadsProjected", "projectedReadAuditLinksRestored", "temporalHistoryRestored", "previousKnowledgePreserved", "packageMembershipRestored", "revokedGrantDeniedAfterRestore", "correctionAcknowledgementsRestored", "independentCorrectionClosurePreserved", "generatedResourcesRemoved"].map(field => [field, true])) }
  const security = { ...base, contract: "pilot.image-security-scan.v3", imageLockSha256: sha(fs.readFileSync(path.join(evidenceRoot, lockName), "utf8")), services: lock.services, blockerCount: 0, scanner: { image: "aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c", version: "Version: 0.76.1", id: `sha256:${sha("scanner")}`, database: { Version: 2, databaseSha256: sha("db"), metadataSha256: sha("db-metadata"), UpdatedAt: now.toISOString(), NextUpdate: "2026-10-29T12:00:00.000Z" } }, images: scans, physicalImageScans: scans.length }
  const inputs: LocalReleaseInputs = { lock: lockName, profile: write("profile.json", profile), receipts: { content: write("content.json", content), runtime: write("runtime.json", runtime), security: write("security.json", security), composed: write("composed.json", composed), recovery: write("recovery.json", recovery) }, scanReports }
  const roots: LocalReleaseRoots = { applicationRoot: root, attesterRoot: root, evidenceRoot }
  const output = path.join(evidenceRoot, "signed.json")
  const seal = () => sealLocalRelease(roots, inputs, privateKey, key.fingerprint, output, now)
  const verify = () => verifyLocalRelease(roots, output, key.publicKeyFile, key.fingerprint, now)
  // Deliberately malformed contract mutations remain confined to unit fixtures.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mutate = (name: string, apply: (value: any) => void) => { const file = path.join(evidenceRoot, name), value = JSON.parse(fs.readFileSync(file, "utf8")); apply(value); fs.writeFileSync(file, JSON.stringify(value)) }
  return { root, roots, key, privateKey, profile, inputs, output, seal, verify, mutate, content, runtime, security, composed, recovery, write, git }
}
function cleanup(value: ReturnType<typeof fixture>) { fs.rmSync(value.root, { recursive: true, force: true }) }

test("real Ed25519 seal verifies retained unit stubs and preserves limited authority/scope", () => {
  const f = fixture(); try { f.seal(); const manifest = f.verify(); assert.equal(manifest.authority, "local-engineering-only"); assert.equal(manifest.productionAuthorized, false); assert.equal(manifest.physicalActionAuthorized, false); assert.equal(manifest.admission, "UNADMITTED"); assert.equal(manifest.profile.recoveryScope, "synthetic-seed"); assert.ok(manifest.files.length > 30) } finally { cleanup(f) }
})

const juliaBundleAttacks: Array<[string, (bundle: Record<string, unknown>) => unknown]> = [
  ["missing bundle", () => undefined], ["null bundle", () => null], ["array bundle", () => []],
  ["wrong contract", value => ({ ...value, contract: "pilot.julia-runtime-package.v2" })],
  ["wrong source", value => ({ ...value, sourceImage: "julia:1.13.2-trixie" })],
  ["wrong frontend", value => ({ ...value, dockerfileFrontend: "docker/dockerfile:1.19.0" })],
  ["missing omissions", value => ({ ...value, omittedTrees: undefined })],
  ["partial omissions", value => ({ ...value, omittedTrees: (value.omittedTrees as string[]).slice(1) })],
  ["expanded omissions", value => ({ ...value, omittedTrees: [...value.omittedTrees as string[], "lib"] })],
  ["widened tree", value => ({ ...value, omittedTrees: ["share/julia", ...(value.omittedTrees as string[]).slice(1)] })],
  ["individual manifest exclusion", value => ({ ...value, omittedTrees: ["share/julia/base/JuliaSyntax/docs/Manifest.toml", ...(value.omittedTrees as string[]).slice(1)] })],
  ["duplicate tree", value => ({ ...value, omittedTrees: Array(4).fill("share/julia/test") })],
  ["unreached verification", value => ({ ...value, runtimeBytesAndLicensesVerified: false })],
  ["truthy verification", value => ({ ...value, runtimeBytesAndLicensesVerified: "true" })],
  ["extra approval claim", value => ({ ...value, productionAuthorized: true })],
  ...[undefined, 0, -1, 0.5, "24", 60_001, Number.MAX_SAFE_INTEGER + 1].map(count => [
    `invalid entry count ${String(count)}`, (value: Record<string, unknown>) => ({ ...value, retainedEntries: count }),
  ] as [string, (bundle: Record<string, unknown>) => unknown]),
  ...[undefined, 0, -1, 0.5, "4", 25, 60_001].map(count => [
    `invalid license count ${String(count)}`, (value: Record<string, unknown>) => ({ ...value, retainedLicenses: count }),
  ] as [string, (bundle: Record<string, unknown>) => unknown]),
]
for (const [name, attack] of juliaBundleAttacks) test(`Julia packaging ${name} cannot receive a release seal`, () => {
  const f = fixture()
  try {
    f.mutate("content.json", value => {
      const row = value.images.find((image: { name: string }) => image.name === "julia")
      row.juliaRuntimeBundle = attack(row.juliaRuntimeBundle)
    })
    assert.throws(f.seal, name)
    assert.equal(fs.existsSync(f.output), false, "Invalid Julia evidence must fail before signature publication.")
  } finally { cleanup(f) }
})

test("a valid signature and refreshed content digest cannot bypass Julia packaging validation", () => {
  const f = fixture()
  try {
    f.seal()
    f.mutate("content.json", value => { value.images.find((row: { name: string }) => row.name === "julia").juliaRuntimeBundle.runtimeBytesAndLicensesVerified = false })
    const bytes = fs.readFileSync(path.join(f.roots.evidenceRoot, f.inputs.receipts.content))
    f.mutate("signed.json", value => {
      const reference = value.manifest.files.find((row: { space: string; file: string }) => row.space === "evidence" && row.file === f.inputs.receipts.content)
      reference.sha256 = createHash("sha256").update(bytes).digest("hex"); reference.bytes = bytes.length
      value.signature = sign(null, Buffer.from(canonical(value.manifest)), fs.readFileSync(f.privateKey)).toString("base64")
    })
    assert.throws(f.verify, /Julia runtime bytes and license verification was not reached/)
  } finally { cleanup(f) }
})

test("signature, document bytes, missing files and caller trust anchors fail closed", () => {
  for (const attack of ["signature", "tamper", "missing", "self-trust"] as const) {
    const f = fixture(); try {
      f.seal()
      if (attack === "signature") f.mutate("signed.json", value => { value.manifest.productionAuthorized = true })
      if (attack === "tamper") fs.appendFileSync(path.join(f.roots.evidenceRoot, f.inputs.receipts.content), " ")
      if (attack === "missing") fs.unlinkSync(path.join(f.roots.evidenceRoot, "node-bom.json"))
      if (attack === "self-trust") {
        const pair = generateKeyPairSync("ed25519"), pem = pair.publicKey.export({ type: "spki", format: "pem" })
        f.mutate("signed.json", value => { value.publicKeyFingerprint = localReleasePublicKeyFingerprint(Buffer.from(pem)); value.signature = sign(null, Buffer.from(canonical(value.manifest)), pair.privateKey).toString("base64"); value.publicKey = pem })
      }
      assert.throws(f.verify)
    } finally { cleanup(f) }
  }
})

test("invalid source, role, digest, finding, duplicate/reference and unreached checks cannot be sealed", () => {
  const attacks: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => f.mutate("content.json", value => { value.sourceCommit = "f".repeat(40) }),
    f => f.mutate("content.json", value => { value.images.pop() }),
    f => f.mutate("content.json", value => { value.images.push(value.images[0]) }),
    f => f.mutate("runtime.json", value => { value.runtimes[0].transformations[0].transformation.sourceDigest = "f".repeat(64) }),
    f => f.mutate("security.json", value => { value.images[0].image = `sha256:${"f".repeat(64)}` }),
    f => f.mutate("composed.json", value => { value.checks.pop(); value.checkCount-- }),
    f => f.mutate("recovery.json", value => { delete value.authenticationFailureRefused }),
    f => f.mutate("profile.json", value => { value.recoveryScope = "actual-locked-workers" }),
    f => { f.inputs.receipts.content = "../outside.json" },
    f => { f.inputs.receipts.content = f.inputs.receipts.runtime },
    f => fs.writeFileSync(path.join(f.roots.evidenceRoot, "profile.json"), '{"contract":"x","contract":"y"}'),
    f => fs.writeFileSync(path.join(f.root, "method.txt"), "modified"),
    f => f.mutate("node-vuln.json", value => { value.Results[0].Vulnerabilities.push({ Severity: "HIGH", VulnerabilityID: "CVE-unit", PkgName: "unit", InstalledVersion: "1" }) }),
  ]
  for (const attack of attacks) { const f = fixture(); try { attack(f); assert.throws(f.seal); assert.equal(fs.existsSync(f.output), false) } finally { cleanup(f) } }
})

test("ordinary file and key freshness boundaries reject links, hardlinks and overwrite", () => {
  const f = fixture(); try {
    assert.throws(() => generateLocalReleaseKey(path.dirname(f.privateKey), f.root))
    const linked = path.join(f.roots.evidenceRoot, "linked.json"); fs.symlinkSync(path.join(f.roots.evidenceRoot, "content.json"), linked); assert.throws(() => readLocalReleaseBytes(linked))
    fs.unlinkSync(linked); fs.linkSync(path.join(f.roots.evidenceRoot, "content.json"), linked); assert.throws(f.seal)
    fs.unlinkSync(linked); f.seal(); assert.throws(f.seal)
  } finally { cleanup(f) }
})

test("verification uses the current clock and exact frozen source", () => {
  const f = fixture(); try {
    f.seal()
    assert.throws(() => verifyLocalRelease(f.roots, f.output, f.key.publicKeyFile, f.key.fingerprint, new Date(now.getTime() + 25 * 3600_000)))
    fs.writeFileSync(path.join(f.root, "method.txt"), "later-code"); f.git("add", "method.txt"); f.git("commit", "--quiet", "-m", "Later code")
    assert.throws(f.verify)
  } finally { cleanup(f) }
})

function fullRecovery(f: ReturnType<typeof fixture>) {
  const alerts = alertRecoveryFixture({ tenantId: f.composed.firstJob.tenantId, ruleId: "image-temperature", repeatDeclaration: false, succeededJobs: 8 })
  f.mutate("profile.json", value => { value.recoveryScope = "actual-locked-workers" })
  const corridor = corridorReleaseFixture({ sourceCommit: f.composed.sourceCommit, tenantId: f.composed.firstJob.tenantId, images: f.composed.imageLock.images, catalog: f.profile.catalog })
  const acquisition = acquisitionReleaseFixture({ sourceCommit: f.composed.sourceCommit, tenantId: f.composed.firstJob.tenantId, image: f.composed.imageLock.images.node, sourceDigest: sha("unit-source"), applicationModules: Object.fromEntries(["src/pilot/acquisition-control.ts", "src/pilot/acquisition-plans.ts"].map(file => [path.join(f.root, "platform/industrial-data-platform", file), sha("unit producer")])) })
  f.mutate("composed.json", value => {
    value.acquisitionWorkflow = acquisition
    value.alertWorkflow = { contract: "orphic.image-alert-rehearsal.v1", sourceCommit: f.composed.sourceCommit, tenantId: f.composed.firstJob.tenantId, ruleId: "image-temperature", apiImage: f.composed.imageLock.images.app,
      ruleRevisions: 2, retainedReferences: alerts.references.map(row => row.reference), occurrences: ["ALERT", "HELD"].map((finding, i) => ({ occurrenceId: `occ-${i}`, messageDigest: `sha256:${sha(`message-${i}`)}`, finding, attempt: 1, state: "ACKNOWLEDGED" })), cursor: 2, activeDeliveries: 0,
      duplicateIngestDeduplicated: true, duplicateAckDeduplicated: true, wrongActorAndForeignAcksRefused: true, changedMessageAckRefused: true, cookieControlsVerified: true, partialHeld: true, physicalActionAuthorized: false }
    value.checks.push({ case: "Cookie-governed image alerts retain exact evidence, require distinct authenticated receiver ACKs and drain ALERT plus HELD custody before recovery", result: "passed" }); value.checkCount++
    value.corridorWorkflow = corridor
    value.configurationScope.executionProfiles = ["local-object-storage", "local-inspection", "workflow-local", "acquisition-local"]
    for (const controller of ["workflow-controller", "acquisition-controller"]) value.serviceIdentities[controller] = { imageId: f.composed.imageLock.images.node, running: true, networkMode: "unit" }
  })
  const restored = [...[f.composed.firstJob, f.composed.recoveredJob].map(job => ({ tenantId: "unit-tenant", jobId: job.jobId, outputDigest: job.outputDigest })), ...corridor.children.map(job => ({ tenantId: corridor.tenantId, jobId: job.jobId, outputDigest: job.outputDigest })), ...acquisition.children.map(job => ({ tenantId: acquisition.tenantId, jobId: job.jobId, outputDigest: job.outputDigest }))]
  f.write("recovery.json", {
    contract: "pilot.restore-rehearsal.v6", generatedAt: now.toISOString(), result: "passed", sourceCommit: f.composed.sourceCommit, sourceDirty: false, sourceUnchangedAtCompletion: true,
    imageLockSha256: f.composed.imageLockSha256, images: f.composed.imageLock.images,
    archivePlaintextSha256: sha("unit-archive"), archiveCiphertextSha256: sha("unit-ciphertext"), backupManifestSha256: sha("unit-backup"), checkpointDigest: alerts.checkpointDigest, alertRecovery: alerts.alertRecovery, postgresDumpSha256: sha("unit-db"), objectManifestSha256: alerts.objectManifestSha256, recoveryBucket: alerts.recoveryBucket, objectCorpusSha256: sha("unit-corpus"), journalFileSha256: sha("unit-journal"), journalCorpusSha256: sha("unit-journal-corpus"),
    backupId: "unit-backup", checkpointWalLsn: "0/ABCDEF", journalEntries: 2, journalHeadSeq: 2, journalBlobs: 2, journalHeadHash: sha("unit-head"),
    componentCustodyContract: "pilot.restore-rehearsal.v4", executionProvenance: "CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT", databaseOwner: "pilot_admin", databaseAclsPreserved: true, sourceRoleCredentialsRestored: false, generatedResourcesRemoved: true,
    databaseValidation: { contract: "pilot.postgres-restore.v4", result: "passed", schemaVersion: SCALE_SCHEMA_VERSION, scaleRuntimeTables: SCALE_SCHEMA_TABLE_COUNT, exactCatalogIdentities: "passed", apiReviewerAclPreflight: "passed", metricsAclPreflight: "passed", liveVolumeModified: false },
    journalReplayed: true, computeResultObjectsVerified: true, liveVolumesModified: false,
    postgresTables: SCALE_SCHEMA_TABLE_COUNT, schemaVersion: SCALE_SCHEMA_VERSION, objectFiles: 2, restoredObjectFiles: 2, duplicateObjectFiles: 0,
    computeResults: restored.length, restoredComputeResults: restored, computeRecovery: computeRecoveryFixture(restored, alerts),
  })
}

test("a fresh signature and refreshed restore digest cannot bypass authenticated compute-result evidence", () => {
  const f = fixture()
  try {
    fullRecovery(f); f.seal()
    f.mutate("recovery.json", value => { delete value.computeRecovery })
    const bytes = fs.readFileSync(path.join(f.roots.evidenceRoot, f.inputs.receipts.recovery))
    f.mutate("signed.json", value => {
      const reference = value.manifest.files.find((row: { space: string; file: string }) => row.space === "evidence" && row.file === f.inputs.receipts.recovery)
      reference.sha256 = createHash("sha256").update(bytes).digest("hex"); reference.bytes = bytes.length
      value.signature = sign(null, Buffer.from(canonical(value.manifest)), fs.readFileSync(f.privateKey)).toString("base64")
    })
    assert.throws(f.verify, /compute-result recovery/)
  } finally { cleanup(f) }
})

test("full unit contract closes only when operational, acquisition and corridor result identities survive restore", () => {
  const f = fixture(); try {
    fullRecovery(f); f.seal(); const manifest = f.verify(); assert.equal(manifest.status, "LOCAL_ENGINEERING_CLOSURE"); assert.equal(manifest.productionAuthorized, false)
  } finally { cleanup(f) }
  for (const attack of ["absent", "digest", "tenant", "duplicate", "old-contract", "image", "cleanup", "unreached", "source-custody", "database", "alert-missing", "alert-corrupt", "alert-row-loss", "alert-checkpoint", "image-alert-missing", "image-alert-reference", "image-alert-ack", "compute-witness-missing", "compute-witness-empty", "compute-witness-unauthenticated", "compute-witness-checkpoint"] as const) {
    const value = fixture(); try {
      fullRecovery(value)
      if (attack === "absent") value.mutate("recovery.json", row => { row.restoredComputeResults.pop(); row.computeResults-- })
      if (attack === "digest") value.mutate("recovery.json", row => { row.restoredComputeResults[1].outputDigest = sha("different-result") })
      if (attack === "tenant") value.mutate("recovery.json", row => { row.restoredComputeResults[1].tenantId = "foreign-tenant" })
      if (attack === "compute-witness-missing") value.mutate("recovery.json", row => { delete row.computeRecovery })
      if (attack === "compute-witness-empty") value.mutate("recovery.json", row => { row.computeRecovery.objects = [] })
      if (attack === "compute-witness-unauthenticated") value.mutate("recovery.json", row => { row.computeRecovery.objects[0].authenticatedDecryption = false })
      if (attack === "compute-witness-checkpoint") value.mutate("recovery.json", row => { row.computeRecovery.checkpointDigest = sha("another-checkpoint") })
      if (attack === "database") value.mutate("recovery.json", row => { delete row.databaseValidation.apiReviewerAclPreflight })
      if (attack === "image-alert-missing") value.mutate("composed.json", row => { delete row.alertWorkflow })
      if (attack === "image-alert-reference") value.mutate("composed.json", row => { row.alertWorkflow.retainedReferences[0].observationDigest = `sha256:${sha("changed-reference")}` })
      if (attack === "image-alert-ack") value.mutate("composed.json", row => { row.alertWorkflow.occurrences[0].state = "PENDING" })
      if (attack === "alert-missing") value.mutate("recovery.json", row => { delete row.alertRecovery })
      if (attack === "alert-corrupt") value.mutate("recovery.json", row => { row.alertRecovery.restored.alertStateDigest = sha("changed-ack") })
      if (attack === "alert-row-loss") value.mutate("recovery.json", row => { row.alertRecovery.restored.alertDeliveryEventCount-- })
      if (attack === "alert-checkpoint") value.mutate("recovery.json", row => { row.alertRecovery.checkpoint.walLsn = "0/123" })
      if (attack === "duplicate") value.mutate("recovery.json", row => { row.restoredComputeResults.push(row.restoredComputeResults[0]); row.computeResults++ })
      if (attack === "old-contract") value.mutate("recovery.json", row => { row.contract = "pilot.restore-rehearsal.v5" })
      if (attack === "image") value.mutate("recovery.json", row => { row.images.node = `sha256:${sha("other-image")}` })
      if (attack === "cleanup") value.mutate("composed.json", row => { row.cleanup.composeRemoved = false })
      if (attack === "unreached") value.mutate("composed.json", row => { row.recoveredJob.attempt = 1 })
      if (attack === "source-custody") value.mutate("composed.json", row => { row.sourceHashes["scripts/rehearse-local-image-stack.ts"] = sha("other-producer") })
      assert.throws(value.seal)
    } finally { cleanup(value) }
  }
})

test("a distinct clean attester commit preserves original application and producer identities", () => {
  const f = fixture(), attester = `${f.root}-attester`
  try {
    f.git("worktree", "add", "--quiet", "--detach", attester, "HEAD")
    fs.writeFileSync(path.join(attester, "attester-only.txt"), "later attester code")
    execFileSync("git", ["-C", attester, "add", "attester-only.txt"])
    execFileSync("git", ["-C", attester, "commit", "--quiet", "-m", "Distinct unit attester"])
    f.roots.attesterRoot = attester; f.roots.producerRoot = f.root
    f.seal(); const manifest = f.verify()
    assert.notEqual(manifest.attesterCommit, manifest.applicationCommit)
    assert.equal(manifest.applicationCommit, manifest.producerCommit)
  } finally { fs.rmSync(attester, { recursive: true, force: true }); cleanup(f) }
})


test("composed implementation count and capability definition count remain distinct and independently bound", () => {
  const valid = fixture(true)
  try { valid.seal(); const manifest = valid.verify(); assert.equal(manifest.profile.catalog.length, manifest.profile.catalogDefinitions + 1); assert.equal(manifest.profile.catalogDefinitions, 8) } finally { cleanup(valid) }
  for (const field of ["catalogCount", "capabilityDefinitionCount"] as const) {
    const value = fixture(true)
    try { value.mutate("composed.json", row => { row[field]-- }); assert.throws(value.seal) } finally { cleanup(value) }
  }
})


test("composed source census requires the retained backup/recovery helper", () => {
  for (const helper of ["scripts/local-stack-rehearsal/backup-recovery.ts", "scripts/local-stack-rehearsal/owned-command.ts", "scripts/local-stack-rehearsal/corridor.ts", "scripts/local-stack-rehearsal/acquisition.ts", "scripts/local-stack-rehearsal/image-alerts.ts", "scripts/local-stack-rehearsal/image-alert-client.mjs"]) {
    const value = fixture()
    try { value.mutate("composed.json", row => { delete row.sourceHashes[helper] }); assert.throws(value.seal, /Unexpected or missing contract fields/) }
    finally { cleanup(value) }
  }
})
