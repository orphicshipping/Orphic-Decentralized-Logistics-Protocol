import { validateComputeResultRecovery } from "./compute-result-recovery"
import { SCALE_SCHEMA_TABLE_COUNT } from "../scaling/schema-inventory"
import { validateAlertRecoveryProof } from "./alert-recovery"
import { SCALE_SCHEMA_VERSION } from "../scaling/postgres"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { canonical } from "../foundation/canonical"
import { REDIS_SOURCE, validateCompleteReleaseLock, type CompleteReleaseLock } from "./release-inventory"
import { RELEASE_IMAGE_NAMES, RELEASE_SERVICES } from "./release-image-map"
import { verifyImageScanReports } from "./image-scan-report"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "./release-source"
import { publishReleaseEvidence } from "./release-artifacts"
import { parseStrictJson } from "./strict-json"
import { validateCorridorReleaseCustody } from "./corridor-release-custody"
import { validateAcquisitionReleaseCustody } from "./acquisition-release-custody"
import { qualifyLocalEngineeringProfile, type LocalEngineeringProfileV2 } from "./local-release-catalog"
import { readLocalReleaseBytes, readLocalReleaseJson } from "./local-release-input"
export { readLocalReleaseBytes, readLocalReleaseJson } from "./local-release-input"

const SHA = /^[a-f0-9]{64}$/
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

const PRODUCER_FILES = ["scripts/rehearse-local-image-stack.ts", "scripts/local-stack-rehearsal/identity-and-tls.mjs", "scripts/local-stack-rehearsal/inspect-storage.mjs", "scripts/local-stack-rehearsal/tsconfig.json", "scripts/local-stack-rehearsal/advanced-methods.ts", "scripts/local-stack-rehearsal/browser-response-capture.ts", "scripts/local-stack-rehearsal/browser-fetch-observer.js", "scripts/local-stack-rehearsal/source-custody.ts", "platform/industrial-data-platform/src/pilot/release-source.ts", "platform/industrial-data-platform/src/pilot/release-artifacts.ts", "platform/industrial-data-platform/src/pilot/local-docker.ts", "scripts/local-stack-rehearsal/backup-recovery.ts", "scripts/local-stack-rehearsal/owned-command.ts", "scripts/local-stack-rehearsal/corridor.ts", "scripts/local-stack-rehearsal/acquisition.ts", "scripts/local-stack-rehearsal/image-alerts.ts", "scripts/local-stack-rehearsal/image-alert-client.mjs"]
const APPLICATION_MODULES: Record<string, string> = { operations: "src/pilot/operations-rehearsal.ts", custody: "src/pilot/governed-compute.ts", approvals: "src/pilot/approval.ts", rehearsal: "src/pilot/rehearsal.ts", fixtures: "tests/catalog-public-fixture.ts", corridorFixture: "tests/fixtures/corridor-workflow.ts", acquisitionControl: "src/pilot/acquisition-control.ts", acquisitionPlans: "src/pilot/acquisition-plans.ts", releaseImages: "src/pilot/release-readiness.ts", releaseInventory: "src/pilot/release-inventory.ts", releaseLock: "src/pilot/release-lock-file.ts" }
const DEPENDENCY_MANIFESTS = ["platform/industrial-data-platform/package.json", "platform/industrial-data-platform/package-lock.json"]

const KINDS = ["content", "runtime", "security", "composed", "recovery"] as const
type Kind = typeof KINDS[number]
type Row = Record<string, unknown>
function equalJson(actual: unknown, expected: unknown, message?: string) { assert.equal(canonical(actual), canonical(expected), message) }
export type CatalogExpectation = { id: string; version: string; sourceDigest: string; sourceFile: string; runtime: "node" | "python" | "rust" | "julia" }
/** Requirements are caller policy, never inferred from a receipt's success flag. */
export type LocalEngineeringProfileV1 = {
  contract: "pilot.local-engineering-requirements.v1"
  catalog: CatalogExpectation[]
  catalogDefinitions: number
  recoveryScope: "synthetic-seed" | "actual-locked-workers"
}
export type LocalEngineeringProfile = LocalEngineeringProfileV1 | LocalEngineeringProfileV2
export type LocalReleaseInputs = {
  lock: string; receipts: Record<Kind, string>; profile: string
  scanReports: Record<string, { vulnerability: string; sbom: string }>
}
type Reference = { space: "evidence" | "application" | "producer"; file: string; sha256: string; bytes: number }
export type LocalReleaseManifest = {
  contract: "pilot.local-release-manifest.v1"; generatedAt: string; release: string
  applicationCommit: string; attesterCommit: string; producerCommit: string
  inputs: LocalReleaseInputs; files: Reference[]
  images: CompleteReleaseLock["images"]; services: CompleteReleaseLock["services"]
  canonicalComposeSha256: string; profile: LocalEngineeringProfile
  status: "LOCAL_ENGINEERING_CLOSURE" | "LIMITED_ENGINEERING_EVIDENCE"
  authority: "local-engineering-only"; productionAuthorized: false; admission: "UNADMITTED"; physicalActionAuthorized: false
}
export type LocalReleaseEnvelope = {
  contract: "pilot.local-release-signature.v1"; algorithm: "Ed25519"
  publicKeyFingerprint: string; signature: string; manifest: LocalReleaseManifest
}
export type LocalReleaseRoots = { evidenceRoot: string; applicationRoot: string; attesterRoot: string; producerRoot?: string }
function object(value: unknown): Row {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), "Expected a JSON object.")
  return value as Row
}
function keys(value: Row, expected: readonly string[]) { equalJson(Object.keys(value).sort(), [...expected].sort(), "Unexpected or missing contract fields.") }
function array(value: unknown, maximum = 10_000): unknown[] { assert.ok(Array.isArray(value) && value.length <= maximum, "Expected a bounded array."); return value }
function text(value: unknown): string { assert.ok(typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(value), "Expected bounded text."); return value }
function hash(value: Buffer | string): string { return createHash("sha256").update(value).digest("hex") }
function relative(value: unknown): string {
  const file = text(value)
  assert.ok(!path.isAbsolute(file) && !file.includes("\\") && file.split("/").every(part => part && part !== "." && part !== ".."), "Unsafe retained file reference.")
  return file
}
function validateProfile(value: unknown): LocalEngineeringProfileV1 {
  const profile = object(value); keys(profile, ["contract", "catalog", "catalogDefinitions", "recoveryScope"])
  assert.equal(profile.contract, "pilot.local-engineering-requirements.v1")
  assert.ok(profile.recoveryScope === "synthetic-seed" || profile.recoveryScope === "actual-locked-workers", "Unknown recovery scope.")
  assert.ok(Number.isSafeInteger(profile.catalogDefinitions) && Number(profile.catalogDefinitions) > 0 && Number(profile.catalogDefinitions) <= 10_000, "Missing expected catalog definition count.")
  const seen = new Set<string>(), runtimes = new Set<string>()
  for (const item of array(profile.catalog, 10_000)) {
    const row = object(item); keys(row, ["id", "version", "sourceDigest", "sourceFile", "runtime"])
    const id = `${text(row.id)}@${text(row.version)}`
    assert.ok(!seen.has(id) && SHA.test(text(row.sourceDigest)) && ["node", "python", "rust", "julia"].includes(text(row.runtime)), "Invalid or duplicate catalog expectation.")
    relative(row.sourceFile); seen.add(id); runtimes.add(row.runtime as string)
  }
  assert.equal(runtimes.size, 4, "Requirements must cover all four worker runtimes.")
  return profile as LocalEngineeringProfileV1
}
function fresh(value: unknown, now: number, maximumAge = 24 * 3600_000) {
  const time = Date.parse(text(value))
  assert.ok(Number.isFinite(time) && time <= now + 300_000 && now - time <= maximumAge, "Evidence is future-dated, stale or undated.")
}
function passed(value: unknown, contract: string, lock: CompleteReleaseLock, now: number): Row {
  const receipt = object(value)
  assert.equal(receipt.contract, contract, "Unsupported receipt contract."); assert.equal(receipt.result, "passed")
  assert.equal(receipt.sourceCommit, lock.source.commit, "Receipt source differs from image source.")
  assert.equal(receipt.sourceUnchangedAtCompletion, true, "Receipt does not retain clean source completion.")
  if (receipt.sourceDirty !== undefined) assert.equal(receipt.sourceDirty, false)
  for (const field of ["productionAuthorized", "productionQualified", "physicalActionAuthorized"]) if (receipt[field] !== undefined) assert.equal(receipt[field], false, "Receipt crosses local engineering authority.")
  if (receipt.admission !== undefined) assert.equal(receipt.admission, "UNADMITTED")
  if (receipt.release !== undefined) assert.equal(receipt.release, lock.release)
  fresh(receipt.generatedAt, now)
  return receipt
}
function byRole(value: unknown, roles: readonly string[], field: string): Map<string, Row> {
  const result = new Map<string, Row>()
  for (const entry of array(value, 128)) {
    const row = object(entry), role = text(row[field]); assert.ok(roles.includes(role) && !result.has(role), "Unknown or duplicate receipt role."); result.set(role, row)
  }
  assert.equal(result.size, roles.length, "Receipt has incomplete role coverage.")
  return result
}
function trueFields(row: Row, fields: string[]) { for (const field of fields) assert.equal(row[field], true, `Required check was not reached: ${field}.`) }
function juliaRuntimePackage(value: unknown) {
  const bundle = object(value)
  keys(bundle, ["contract", "sourceImage", "dockerfileFrontend", "retainedEntries", "retainedLicenses", "omittedTrees", "runtimeBytesAndLicensesVerified"])
  // Independent receipt policy: keep build-script imports out of the attester.
  assert.equal(bundle.contract, "pilot.julia-runtime-package.v1", "Unsupported Julia packaging contract.")
  assert.equal(bundle.sourceImage, "julia:1.13.2-trixie@sha256:76f69113719a53d3b5b4fc57fb33e6a112b28ab81b7bdcdb7af1dd7fbfa73f0e", "Julia packaging source differs from the reviewed runtime.")
  assert.equal(bundle.dockerfileFrontend, "docker/dockerfile:1.19.0@sha256:b6afd42430b15f2d2a4c5a02b919e98a525b785b1aaff16747d2f623364e39b6", "Julia packaging frontend differs from the reviewed toolchain.")
  equalJson(array(bundle.omittedTrees, 4), ["share/julia/base/JuliaSyntax/docs", "share/julia/stdlib/v1.13/Tar/test", "share/julia/test", "packages/PrecompileTools/QUxvR/docs"], "Julia packaging omissions differ from the four reviewed whole trees.")
  // The packager bounds each of the vendor and depot inventories at 30,000.
  assert.ok(Number.isSafeInteger(bundle.retainedEntries) && Number(bundle.retainedEntries) > 0 && Number(bundle.retainedEntries) <= 60_000, "Invalid Julia retained-entry count.")
  assert.ok(Number.isSafeInteger(bundle.retainedLicenses) && Number(bundle.retainedLicenses) > 0 && Number(bundle.retainedLicenses) <= Number(bundle.retainedEntries), "Invalid Julia retained-license count.")
  assert.equal(bundle.runtimeBytesAndLicensesVerified, true, "Julia runtime bytes and license verification was not reached.")
}
function content(value: unknown, lock: CompleteReleaseLock, profile: LocalEngineeringProfile, now: number) {
  const receipt = passed(value, "pilot.image-content.v1", lock, now), rows = byRole(receipt.images, RELEASE_IMAGE_NAMES, "name")
  for (const role of RELEASE_IMAGE_NAMES) {
    const row = rows.get(role)!; assert.equal(row.image, lock.images[role])
    if (role === "gateway") {
      const gateway = object(row.gateway); assert.equal(gateway.contract, "orphic/oauth2-proxy-image-content/v1"); assert.equal(gateway.imageId, row.image); assert.equal(gateway.result, "passed")
      for (const field of ["binarySha256", "sourceManifestSha256", "buildManifestSha256"]) assert.match(text(gateway[field]), SHA)
      trueFields(object(gateway.cleanup), ["verificationContainersRemoved", "temporaryDirectoryRemoved"])
    } else if (role === "object" || role === "metrics" || role === "postgres") {
      const runtime = object(row.runtime); assert.equal(runtime.contract, "orphic.auxiliary-runtime-image.v1"); assert.equal(runtime.role, role); assert.equal(runtime.imageId, row.image); assert.equal(runtime.result, "passed")
      assert.match(text(runtime.sourceProvenanceSha256), SHA); trueFields(object(runtime.cleanup), ["ownedContainersRemoved", "privateDirectoryRemoved"])
    } else if (role === "redis") {
      assert.ok(text(row.version).includes(`Redis server v=${REDIS_SOURCE.version} `)); assert.equal(row.sourceReference, lock.artifacts.redis.registryReference)
    } else {
      trueFields(row, ["forbiddenPathsAbsent"])
      assert.ok(array(row.requiredFiles, 1024).length > 0)
      assert.match(text(row.topLevelDigest), SHA)
      if (role !== "twin") {
        trueFields(row, ["runtimePackageManagersAbsent", "runtimeShellAbsent"])
        const binding = object(row.sourceBindings); assert.equal(binding.exactSourceBytes, true); assert.equal(binding.result, "passed")
        assert.equal(binding.catalogMethods, profile.catalog.filter(item => role === "app" || item.runtime === role).length)
        if (role !== "app") { assert.equal(row.kernelUidReadable, 10002); const guardian = object(row.processGuardian); assert.equal(guardian.sourceBound, true); assert.equal(guardian.nativeProbe, "passed") }
        if (role === "julia") juliaRuntimePackage(row.juliaRuntimeBundle)
      }
    }
  }
}
function runtime(value: unknown, lock: CompleteReleaseLock, profile: LocalEngineeringProfile, now: number) {
  const receipt = passed(value, "pilot.multi-runtime-image-rehearsal.v1", lock, now)
  assert.equal(receipt.admission, "UNADMITTED")
  equalJson(receipt.controls, { network: "none", readOnly: true, noNewPrivileges: true, capabilitiesDropped: "ALL", uid: 10002, supervisorUid: 10001 })
  const rows = byRole(receipt.runtimes, ["node", "python", "rust", "julia"], "runtime")
  for (const role of ["node", "python", "rust", "julia"] as const) {
    const row = rows.get(role)!; assert.equal(row.contract, "pilot.runtime-image-rehearsal.v2"); assert.equal(row.image, lock.images[role]); assert.equal(row.result, "passed"); assert.equal(row.admission, "UNADMITTED"); assert.equal(row.authoritative, false); assert.equal(row.network, "none")
    const expected = profile.catalog.filter(item => item.runtime === role), found = new Set<string>()
    for (const entry of array(row.transformations)) {
      const item = object(entry), transformation = object(item.transformation), key = `${transformation.id}@${transformation.version}`
      assert.ok(!found.has(key), "Duplicate runtime transformation."); found.add(key)
      const target = expected.find(target => target.id === transformation.id && target.version === transformation.version)
      assert.ok(target, "Unexpected runtime transformation."); assert.equal(transformation.sourceDigest, target.sourceDigest); assert.equal(item.result, "passed"); assert.match(text(item.outputDigest), SHA)
    }
    assert.equal(found.size, expected.length); assert.equal(row.transformationCount, expected.length)
  }
}

/** Build and validate closure; success means authenticity/declared scope only. */
export function buildLocalReleaseManifest(roots: LocalReleaseRoots, rawInputs: LocalReleaseInputs, now = new Date()): LocalReleaseManifest {
  const application = captureCleanReleaseSource(roots.applicationRoot), attester = captureCleanReleaseSource(roots.attesterRoot), producer = captureCleanReleaseSource(roots.producerRoot ?? roots.attesterRoot)
  assert.equal(application.commonDirectory, attester.commonDirectory); assert.equal(application.commonDirectory, producer.commonDirectory)
  const rootFor = (space: Reference["space"]) => space === "application" ? application.root : space === "producer" ? producer.root : roots.evidenceRoot
  const files: Reference[] = [], seen = new Set<string>()
  let retainedBytes = 0
  const retain = (reference: Reference) => { retainedBytes += reference.bytes; assert.ok(files.length < 4096 && retainedBytes <= 256 * 1024 * 1024, "Retained evidence exceeds aggregate bounds."); files.push(reference) }
  const read = (space: Reference["space"], name: string) => {
    const file = relative(name), id = `${space}:${file}`
    assert.ok(!seen.has(id), "Duplicate retained document reference."); seen.add(id)
    const bytes = readLocalReleaseBytes(path.join(rootFor(space), file))
    retain({ space, file, sha256: hash(bytes), bytes: bytes.length })
    return parseStrictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  }
  const inputs = object(rawInputs); keys(inputs, ["lock", "receipts", "profile", "scanReports"])
  keys(object(inputs.receipts), KINDS)
  const lock = validateCompleteReleaseLock(read("evidence", rawInputs.lock)), lockDigest = files.at(-1)!.sha256
  assert.equal(lock.source.commit, application.commit, "Image lock must bind the frozen application checkout.")
  const rawProfile = read("evidence", rawInputs.profile)
  const v2 = object(rawProfile).contract === "pilot.local-engineering-requirements.v2"
    ? qualifyLocalEngineeringProfile(rawProfile, application.root, attester.root) : null
  const profile = v2?.profile ?? validateProfile(rawProfile)
  // Preserve exact expected method source bytes, including multiple definitions
  // from one source. Requirements still describe a declared engineering scope.
  for (const item of v2 ? [] : profile.catalog) {
    const file = relative(item.sourceFile), id = `application:${file}`
    if (seen.has(id)) { assert.equal(files.find(ref => ref.space === "application" && ref.file === file)?.sha256, item.sourceDigest); continue }
    const bytes = readLocalReleaseBytes(path.join(application.root, file))
    assert.equal(hash(bytes), item.sourceDigest, "Expected method source differs from frozen application bytes.")
    seen.add(id); retain({ space: "application", file, sha256: item.sourceDigest, bytes: bytes.length })
  }
  for (const input of v2?.files ?? []) { seen.add(`application:${input.file}`); retain({ space: "application", ...input }) }
  for (const [file, digest] of Object.entries(lock.configuration.files)) {
    const bytes = readLocalReleaseBytes(path.join(application.root, relative(file)), 4 * 1024 * 1024)
    assert.equal(hash(bytes), digest, "Configuration differs from the image lock.")
    assert.ok(!seen.has(`application:${file}`)); seen.add(`application:${file}`); retain({ space: "application", file, sha256: digest, bytes: bytes.length })
  }
  const receipts = Object.fromEntries(KINDS.map(kind => [kind, read("evidence", rawInputs.receipts[kind])])) as Record<Kind, unknown>
  content(receipts.content, lock, profile, now.getTime()); runtime(receipts.runtime, lock, profile, now.getTime())
  const security = passed(receipts.security, "pilot.image-security-scan.v3", lock, now.getTime())
  assert.equal(security.imageLockSha256, lockDigest); equalJson(security.services, lock.services); assert.equal(security.blockerCount, 0)
  const scanner = object(security.scanner), database = object(scanner.database)
  assert.match(text(scanner.id), /^sha256:[a-f0-9]{64}$/); assert.equal(scanner.image, "aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c"); assert.match((typeof scanner.version === "string" ? scanner.version : ""), /(?:^|\n)Version:\s*0\.76\.1(?:\s|$)/); assert.equal(database.Version, 2); assert.match(text(database.databaseSha256), SHA); assert.match(text(database.metadataSha256), SHA)
  fresh(database.UpdatedAt, now.getTime(), 48 * 3600_000); assert.ok(Date.parse(text(database.NextUpdate)) > now.getTime(), "Advisory database expired.")
  const scans = byRole(security.images, RELEASE_IMAGE_NAMES, "name"), physical = new Set(Object.values(lock.images))
  equalJson(Object.keys(object(rawInputs.scanReports)).sort(), [...physical].sort(), "Retained scans must cover exactly the physical images.")
  assert.equal(security.physicalImageScans, physical.size)
  for (const image of physical) {
    const pair = rawInputs.scanReports[image]; keys(object(pair), ["vulnerability", "sbom"])
    const vulnerability = read("evidence", pair.vulnerability), vulnerabilityHash = files.at(-1)!.sha256
    const sbom = read("evidence", pair.sbom), sbomHash = files.at(-1)!.sha256
    for (const role of RELEASE_IMAGE_NAMES.filter(role => lock.images[role] === image)) {
      const row = scans.get(role)!, artifact = lock.artifacts[role]
      assert.equal(row.image, image); assert.equal(row.vulnerabilityReportSha256, vulnerabilityHash); assert.equal(row.sbomSha256, sbomHash)
      const checked = verifyImageScanReports(vulnerability, sbom, { imageId: image, osFamily: artifact.osFamily, osVersion: artifact.osVersion, architecture: "amd64" })
      assert.equal(checked.high + checked.critical, 0, "Retained scanner report contains blocking findings.")
      for (const field of ["high", "critical", "vulnerabilityIds", "coverage"] as const) equalJson(row[field], checked[field])
    }
  }
  // Every imported application module and host dependency declaration is
  // retained from its original source, independently of producer code changes.
  const retainSource = (space: "application" | "producer", file: string, digest: unknown) => {
    relative(file); assert.match(text(digest), SHA)
    const prior = files.find(ref => ref.space === space && ref.file === file)
    if (prior) { assert.equal(prior.sha256, digest); return }
    const bytes = readLocalReleaseBytes(path.join(rootFor(space), file)); assert.equal(hash(bytes), digest, "Producer/application source custody differs from committed checkout.")
    seen.add(`${space}:${file}`); retain({ space, file, sha256: digest as string, bytes: bytes.length })
  }
  const sourceHashes = object(object(receipts.composed).sourceHashes); keys(sourceHashes, PRODUCER_FILES)
  for (const [file, digest] of Object.entries(sourceHashes)) retainSource("producer", file, digest)
  const custody = object(object(receipts.composed).sourceCustody), dependencies = object(custody.dependencyManifests), modules = object(custody.applicationInputs)
  keys(dependencies, DEPENDENCY_MANIFESTS); keys(modules, Object.keys(APPLICATION_MODULES))
  for (const [file, digest] of Object.entries(dependencies)) { retainSource("application", file, digest); retainSource("producer", file, digest) }
  for (const [kind, module] of Object.entries(modules)) {
    const row = object(module); keys(row, ["file", "sha256"])
    const file = `platform/industrial-data-platform/${APPLICATION_MODULES[kind]}`
    assert.equal(path.relative(text(object(custody.application).root), text(row.file)), file, "Imported application module path differs from the fixed source contract.")
    retainSource("application", file, row.sha256)
  }
  validateComposed(receipts.composed, lock, lockDigest, producer.commit, profile, now.getTime())
  if (profile.recoveryScope === "actual-locked-workers") {
    const tenantId = text(object(object(receipts.composed).firstJob).tenantId)
    validateCorridorReleaseCustody(object(receipts.composed).corridorWorkflow, { sourceCommit: lock.source.commit, tenantId, images: lock.images, catalog: profile.catalog })
    const acquisition = profile.catalog.find(item => item.id === "acquisition.extract-usgs" && item.version === "acquisition.extract-usgs.v1")
    assert.ok(acquisition && acquisition.runtime === "node", "Acquisition requirements are absent from the selected frozen catalog.")
    const applicationModules = Object.fromEntries(["acquisitionControl", "acquisitionPlans"].map(kind => [text(object(modules[kind]).file), text(object(modules[kind]).sha256)]))
    validateAcquisitionReleaseCustody(object(receipts.composed).acquisitionWorkflow, { sourceCommit: lock.source.commit, tenantId, image: lock.images.node, sourceDigest: acquisition.sourceDigest, applicationModules })
    validateImageAlerts(object(receipts.composed), object(receipts.recovery), lock, tenantId)
  }
  validateRecovery(receipts.recovery, receipts.composed, lock, lockDigest, profile, now.getTime())
  for (const reference of files) assert.equal(hash(readLocalReleaseBytes(path.join(rootFor(reference.space), reference.file))), reference.sha256, "Retained bytes changed while sealing.")
  for (const source of [application, attester, producer]) assertReleaseSourceUnchanged(source)
  return { contract: "pilot.local-release-manifest.v1", generatedAt: now.toISOString(), release: lock.release, applicationCommit: application.commit, attesterCommit: attester.commit, producerCommit: producer.commit, inputs: structuredClone(rawInputs), files: files.sort((a, b) => { const left = `${a.space}:${a.file}`, right = `${b.space}:${b.file}`; return left < right ? -1 : left > right ? 1 : 0 }), images: lock.images, services: lock.services, canonicalComposeSha256: lock.configuration.canonicalComposeSha256, profile, status: profile.recoveryScope === "actual-locked-workers" ? "LOCAL_ENGINEERING_CLOSURE" : "LIMITED_ENGINEERING_EVIDENCE", authority: "local-engineering-only", productionAuthorized: false, admission: "UNADMITTED", physicalActionAuthorized: false }
}

function validateImageAlerts(composed: Row, recovery: Row, lock: CompleteReleaseLock, tenantId: string) {
  const alert = object(composed.alertWorkflow)
  keys(alert, ["contract", "sourceCommit", "tenantId", "ruleId", "apiImage", "ruleRevisions", "retainedReferences", "occurrences", "cursor", "activeDeliveries", "duplicateIngestDeduplicated", "duplicateAckDeduplicated", "wrongActorAndForeignAcksRefused", "changedMessageAckRefused", "cookieControlsVerified", "partialHeld", "physicalActionAuthorized"])
  assert.equal(alert.contract, "orphic.image-alert-rehearsal.v1"); assert.equal(alert.sourceCommit, lock.source.commit); assert.equal(alert.tenantId, tenantId)
  assert.equal(alert.ruleId, "image-temperature"); assert.equal(alert.apiImage, lock.images.app); assert.equal(alert.ruleRevisions, 2); assert.equal(alert.cursor, 2); assert.equal(alert.activeDeliveries, 0)
  trueFields(alert, ["duplicateIngestDeduplicated", "duplicateAckDeduplicated", "wrongActorAndForeignAcksRefused", "changedMessageAckRefused", "cookieControlsVerified", "partialHeld"]); assert.equal(alert.physicalActionAuthorized, false)
  const proof = validateAlertRecoveryProof(recovery.alertRecovery, recovery.checkpointDigest, recovery.objectManifestSha256, recovery.recoveryBucket)
  const retained = array(alert.retainedReferences, 4); assert.equal(retained.length, 4)
  const unique = new Set<string>()
  for (const value of retained) {
    const ref = object(value); keys(ref, ["observationId", "observationDigest"]); text(ref.observationId); assert.match(text(ref.observationDigest), /^sha256:[a-f0-9]{64}$/)
    const key = canonical(ref); assert.ok(!unique.has(key)); unique.add(key)
    assert.ok(proof.evidence.references.some(row => row.tenantId === tenantId && row.ruleId === alert.ruleId && row.reference.observationId === ref.observationId && row.reference.observationDigest === ref.observationDigest), "Image alert evidence did not survive authenticated object recovery.")
  }
  const occurrences = array(alert.occurrences, 2); assert.equal(occurrences.length, 2)
  equalJson(occurrences.map(row => object(row).finding).sort(), ["ALERT", "HELD"])
  const ids = new Set<string>()
  for (const value of occurrences) {
    const row = object(value); keys(row, ["occurrenceId", "messageDigest", "finding", "attempt", "state"])
    const id = text(row.occurrenceId); assert.ok(!ids.has(id)); ids.add(id); assert.match(text(row.messageDigest), /^sha256:[a-f0-9]{64}$/); assert.equal(row.attempt, 1); assert.equal(row.state, "ACKNOWLEDGED")
    assert.ok(proof.evidence.references.some(ref => ref.kind === "OCCURRENCE" && ref.tenantId === tenantId && ref.ruleId === alert.ruleId && ref.revision === 2 && ref.rowId === id), "Image alert occurrence did not survive restored SQL custody.")
  }
  assert.ok(array(composed.checks, 1024).some(row => object(row).case === "Cookie-governed image alerts retain exact evidence, require distinct authenticated receiver ACKs and drain ALERT plus HELD custody before recovery" && object(row).result === "passed"), "Image alert qualification check was not reached.")
}

function validateComposed(value: unknown, lock: CompleteReleaseLock, lockDigest: string, producerCommit: string, profile: LocalEngineeringProfile, now: number) {
  const receipt = passed(value, "orphic.local-immutable-image-stack-rehearsal.v3", lock, now)
  equalJson(receipt.imageLock, lock); assert.equal(receipt.imageLockSha256, lockDigest)
  assert.equal(receipt.installedSchema, SCALE_SCHEMA_VERSION, "Composed schema differs from the declared owner contract.")
  const configuration = object(receipt.canonicalReleaseConfiguration)
  assert.equal(configuration.contract, "pilot.complete-release-configuration.v1"); assert.equal(configuration.serviceCount, Object.keys(RELEASE_SERVICES).length); assert.equal(configuration.artifactRoles, RELEASE_IMAGE_NAMES.length); assert.equal(configuration.internalBuildRoles, RELEASE_IMAGE_NAMES.length - 1); assert.equal(configuration.physicalImageCount, new Set(Object.values(lock.images)).size); assert.equal(configuration.productionAuthorized, false)
  equalJson(configuration.imagesByService, Object.fromEntries(Object.entries(RELEASE_SERVICES).map(([service, role]) => [service, lock.images[role]])))
  assert.match(text(configuration.resolvedComposeSha256), SHA)
  equalJson(receipt.configurationScope, { inspectedProfiles: "all", executionProfiles: profile.recoveryScope === "actual-locked-workers" ? ["local-object-storage", "local-inspection", "workflow-local", "acquisition-local"] : ["local-object-storage", "local-inspection"], lockedServiceBindings: Object.keys(RELEASE_SERVICES).length, lockedArtifactRoles: RELEASE_IMAGE_NAMES.length })
  const custody = object(receipt.sourceCustody); assert.equal(custody.contract, "orphic.rehearsal-source-custody.v2")
  assert.equal(object(custody.application).commit, lock.source.commit); assert.equal(object(custody.harness).commit, producerCommit)
  assert.equal(receipt.catalogCount, profile.catalog.length, "Composed implementation inventory differs from expected method rows.")
  assert.equal(receipt.capabilityDefinitionCount, profile.catalogDefinitions, "Composed capability definition inventory differs from expected definitions.")
  assert.match(text(receipt.resolvedComposeSha256), SHA)
  equalJson(receipt.pageErrors, []); assert.equal(receipt.failure, null)
  trueFields(object(receipt.cleanup), ["composeRemoved", "privateDirectoryRemoved"])
  const checks = array(receipt.checks, 1024), labels = new Set<string>()
  for (const check of checks) { const row = object(check); assert.equal(row.result, "passed"); const label = text(row.case); assert.ok(!labels.has(label)); labels.add(label) }
  assert.equal(receipt.checkCount, labels.size)
  for (const label of ["Actual pinned PostgreSQL/S3 services install the complete implementation catalog with locked runtime identities", "Built control panel reads the complete implementation and capability catalogs through its cookie gateway", "Generated local override preserves production identities, isolated executors and private service ports", "Four supervised executor pairs, outbox, API/reviewer, twin and real session gateway are healthy", "No-cookie forged identity, public OAuth auth endpoint and genuine callback without CSRF custody are refused before code redemption", "Actual gateway rejects a correctly signed wrong-nonce ID token after a valid CSRF and PKCE exchange", "A valid TLS/CSRF/PKCE/nonce callback issues a session that authenticates its immediate API read", "Actual PKCE authorization/callback establishes a Secure HttpOnly host session through trusted local TLS", "Cookie-authenticated writes reject missing/foreign origin and non-JSON content", "Panel retains and reads exact encrypted partial observation with zero, null, interval and conflict lineage", "Browser request executes through real queue, Node supervisor/RPC, isolated executor and encrypted retained result", "Actual panel download reopens the exact result with fresh source and export custody", "Separate reviewer service gates a synthetic exact-action dossier delivery", "Read-only probe verifies AES-GCM bytes, exact result digest and one outbox/journal publication", "Real supervisor/executor interruption recovers through lease expiry and publishes one fenced successful result", "Retrying the same browser request returns its durable idempotent job", "Kernel containers retain no storage/identity credentials and browser responses expose no server-side token headers"]) assert.ok(labels.has(label), `Unreached composed workflow check: ${label}.`)
  for (const field of ["firstJob", "recoveredJob"]) { const job = object(receipt[field]); assert.equal(job.contract, "orphic.local-stack-storage-proof.v1"); text(job.tenantId); assert.equal(job.state, "succeeded"); assert.equal(job.imageDigest, lock.images.node); assert.equal(job.authenticatedDecryption, true); assert.equal(job.admission, "UNADMITTED"); assert.equal(job.outboxPublications, 1); assert.equal(job.journalPublications, 1); assert.match(text(job.outputDigest), SHA); text(job.jobId); assert.ok(Number.isSafeInteger(job.attempt) && Number(job.attempt) >= (field === "recoveredJob" ? 2 : 1)) }
  assert.notEqual(object(receipt.firstJob).jobId, object(receipt.recoveredJob).jobId)
  const advancedIds = ["adapter.stac.pydantic", "spatial.rtree", "projection.corridor-delay.julia", "cost.volume-breakpoint", "registration.rigid-correlated", "replay.recorded-multimodal"]
  const advanced = byRole(receipt.advancedMethods, advancedIds, "id")
  for (const id of advancedIds) {
    const row = advanced.get(id)!, expected = profile.catalog.find(item => item.id === id && item.version === row.version)
    assert.ok(expected, "Advanced workflow is outside the exact catalog requirements.")
    assert.equal(row.runtime, expected.runtime); assert.equal(row.imageDigest, lock.images[expected.runtime]); assert.equal(row.admission, "UNADMITTED"); text(row.jobId)
    for (const field of ["outputDigest", "workbenchReadReceipt", "exportReadReceipt", "exportSourceReceipt"]) assert.match(text(row[field]), SHA)
    assert.notEqual(row.exportReadReceipt, row.exportSourceReceipt)
    assert.ok(labels.has(`Advanced workbench ${id}: real receipt selection, profile review/confirmation and supervised ${expected.runtime} result`))
    assert.ok(labels.has(`Control-panel fresh export ${id}: exact supervised result bytes and new linked read custody`))
  }
  const identities = object(receipt.serviceIdentities)
  const executed = ["app", "reviewer", "twin", "worker-node", "worker-python", "worker-rust", "worker-julia", "kernel-node", "kernel-python", "kernel-rust", "kernel-julia", "outbox", "postgres", "minio", "twin-auth", "twin-auth-session"]
  if (profile.recoveryScope === "actual-locked-workers") executed.push("workflow-controller", "acquisition-controller")
  keys(identities, executed)
  for (const service of executed) { const row = object(identities[service]); assert.equal(row.imageId, lock.images[RELEASE_SERVICES[service]]); assert.equal(row.running, true); if (service.startsWith("kernel-")) assert.equal(row.networkMode, "none") }

}
function validateRecovery(value: unknown, composed: unknown, lock: CompleteReleaseLock, lockDigest: string, profile: LocalEngineeringProfile, now: number) {
  if (profile.recoveryScope === "actual-locked-workers") {
    const receipt = passed(value, "pilot.restore-rehearsal.v6", lock, now)
    assert.equal(receipt.imageLockSha256, lockDigest); equalJson(receipt.images, lock.images)
    assert.equal(receipt.componentCustodyContract, "pilot.restore-rehearsal.v4")
    const alertRecovery = validateAlertRecoveryProof(receipt.alertRecovery, receipt.checkpointDigest, receipt.objectManifestSha256, receipt.recoveryBucket)
    assert.equal(receipt.executionProvenance, "CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT")
    assert.equal(receipt.databaseOwner, "pilot_admin"); assert.equal(receipt.databaseAclsPreserved, true); assert.equal(receipt.sourceRoleCredentialsRestored, false); assert.equal(receipt.generatedResourcesRemoved, true)
    const database = object(receipt.databaseValidation)
    assert.equal(database.contract, "pilot.postgres-restore.v4"); assert.equal(database.result, "passed"); assert.equal(database.schemaVersion, SCALE_SCHEMA_VERSION); assert.equal(database.scaleRuntimeTables, receipt.postgresTables)
    for (const field of ["exactCatalogIdentities", "apiReviewerAclPreflight", "metricsAclPreflight"]) assert.equal(database[field], "passed", "Restored database contract check was not reached.")
    assert.equal(database.liveVolumeModified, false)
    trueFields(receipt, ["journalReplayed", "computeResultObjectsVerified"]); assert.equal(receipt.liveVolumesModified, false)
    for (const field of ["archivePlaintextSha256", "archiveCiphertextSha256", "backupManifestSha256", "checkpointDigest", "postgresDumpSha256", "objectManifestSha256", "objectCorpusSha256", "journalFileSha256", "journalCorpusSha256"]) assert.match(text(receipt[field]), SHA)
    const results = array(receipt.restoredComputeResults), identities = new Set<string>()
    for (const entry of results) { const row = object(entry); keys(row, ["tenantId", "jobId", "outputDigest"]); assert.match(text(row.tenantId), /^[a-z0-9][a-z0-9_-]{0,62}$/i); assert.match(text(row.jobId), /^[a-z0-9][a-z0-9_.:-]{0,255}$/i); const id = `${text(row.tenantId)}\0${text(row.jobId)}`; assert.ok(!identities.has(id), "Duplicate recovered result identity."); identities.add(id); assert.match(text(row.outputDigest), SHA) }
    assert.equal(receipt.computeResults, results.length)
    validateComputeResultRecovery(receipt.computeRecovery, { identities: results, checkpointDigest: receipt.checkpointDigest, objectManifestSha256: receipt.objectManifestSha256, recoveryBucket: receipt.recoveryBucket, succeededJobs: alertRecovery.checkpoint.succeededJobs })
    text(receipt.backupId); assert.match(text(receipt.checkpointWalLsn), /^[a-f0-9]+\/[a-f0-9]+$/i)
    for (const field of ["restoredObjectFiles", "duplicateObjectFiles", "journalEntries", "journalHeadSeq", "journalBlobs"]) assert.ok(Number.isSafeInteger(receipt[field]) && Number(receipt[field]) >= 0, `Malformed restore count: ${field}.`)
    assert.equal(receipt.journalHeadSeq, receipt.journalEntries)
    if (Number(receipt.journalEntries) > 0) assert.match(text(receipt.journalHeadHash), SHA)
    else assert.equal(receipt.journalHeadHash, null)
    const completedJobs: Row[] = [object(object(composed).firstJob), object(object(composed).recoveredJob), ...array(object(object(composed).corridorWorkflow).children, 4).map(child => ({ ...object(child), tenantId: object(object(composed).corridorWorkflow).tenantId })), ...array(object(object(composed).acquisitionWorkflow).children, 2).map(child => ({ ...object(child), tenantId: object(object(composed).acquisitionWorkflow).tenantId }))]
    assert.equal(new Set(completedJobs.map(job => text(job.jobId))).size, completedJobs.length, "Separate composed workflows must retain distinct executed jobs.")
    for (const job of completedJobs) { const matches = results.filter(entry => object(entry).tenantId === job.tenantId && object(entry).jobId === job.jobId && object(entry).outputDigest === job.outputDigest); assert.equal(matches.length, 1, "Recovery does not retain the actual composed worker result.") }
    assert.ok(Number.isSafeInteger(receipt.postgresTables) && receipt.postgresTables === SCALE_SCHEMA_TABLE_COUNT); assert.ok(Number.isSafeInteger(receipt.objectFiles) && Number(receipt.objectFiles) > 0); assert.equal(Number(receipt.restoredObjectFiles) + Number(receipt.duplicateObjectFiles), receipt.objectFiles); assert.equal(receipt.schemaVersion, SCALE_SCHEMA_VERSION)
    return
  }
  const receipt = passed(value, "pilot.local-recovery-rehearsal.v1", lock, now)
  assert.equal(receipt.productionQualified, false)
  // Synthetic host recovery cannot silently satisfy locked supervised workers.
  assert.equal(receipt.syntheticImageBindings, true)
  trueFields(receipt, ["journalHeadPreserved", "authenticationFailureRefused", "tamperedSnapshotRefused", "foreignTenantObjectReadRefused", "completedResultRestored", "readCustodyPreserved", "artifactLineagePreserved", "exactCatalogPreserved", "leastPrivilegeCapabilitiesRestored", "signedApiSourceReadsProjected", "projectedReadAuditLinksRestored", "temporalHistoryRestored", "previousKnowledgePreserved", "packageMembershipRestored", "revokedGrantDeniedAfterRestore", "correctionAcknowledgementsRestored", "independentCorrectionClosurePreserved", "generatedResourcesRemoved"])
  assert.match(text(receipt.encryptedArchiveSha256), SHA)
}
function publicKey(bytes: Buffer): KeyObject { const key = createPublicKey(bytes); assert.equal(key.asymmetricKeyType, "ed25519"); return key }
export function localReleasePublicKeyFingerprint(bytes: Buffer): string { return hash(publicKey(bytes).export({ format: "der", type: "spki" })) }
export function sealLocalRelease(roots: LocalReleaseRoots, inputs: LocalReleaseInputs, privateKeyFile: string, expectedPublicKeyFingerprint: string, output: string, now = new Date()): string {
  assert.match(expectedPublicKeyFingerprint, SHA)
  const bytes = readLocalReleaseBytes(privateKeyFile, 16_384), stat = fs.statSync(privateKeyFile)
  assert.equal(stat.mode & 0o777, 0o600, "Private signing key must have mode 0600.")
  assert.equal(fs.statSync(path.dirname(privateKeyFile)).mode & 0o777, 0o700, "Private signing directory must have mode 0700.")
  const key = createPrivateKey(bytes); assert.equal(key.asymmetricKeyType, "ed25519")
  const actual = hash(createPublicKey(key).export({ format: "der", type: "spki" })); assert.equal(actual, expectedPublicKeyFingerprint, "Signing key differs from caller trust anchor.")
  const manifest = buildLocalReleaseManifest(roots, inputs, now)
  const envelope: LocalReleaseEnvelope = { contract: "pilot.local-release-signature.v1", algorithm: "Ed25519", publicKeyFingerprint: actual, signature: sign(null, Buffer.from(canonical(manifest)), key).toString("base64"), manifest }
  return publishReleaseEvidence({ root: roots.attesterRoot, release: manifest.release, kind: "local-attestation", output, evidence: envelope, validateSource: () => { equalJson(buildLocalReleaseManifest(roots, inputs, now), manifest) } })
}
export function verifyLocalRelease(roots: LocalReleaseRoots, envelopeFile: string, expectedPublicKeyFile: string, expectedPublicKeyFingerprint: string, now = new Date()): LocalReleaseManifest {
  // The envelope contains no key and cannot nominate its own trust anchor.
  assert.match(expectedPublicKeyFingerprint, SHA)
  const keyBytes = readLocalReleaseBytes(expectedPublicKeyFile, 16_384)
  assert.equal(localReleasePublicKeyFingerprint(keyBytes), expectedPublicKeyFingerprint, "Caller public key differs from expected fingerprint.")
  const envelope = object(readLocalReleaseJson(envelopeFile)); keys(envelope, ["contract", "algorithm", "publicKeyFingerprint", "signature", "manifest"])
  assert.equal(envelope.contract, "pilot.local-release-signature.v1"); assert.equal(envelope.algorithm, "Ed25519"); assert.equal(envelope.publicKeyFingerprint, expectedPublicKeyFingerprint)
  const signature = text(envelope.signature); assert.match(signature, /^[A-Za-z0-9+/]{86}==$/)
  assert.ok(verify(null, Buffer.from(canonical(envelope.manifest)), publicKey(keyBytes), Buffer.from(signature, "base64")), "Invalid local release signature.")
  const manifest = object(envelope.manifest); fresh(manifest.generatedAt, now.getTime())
  for (const field of ["applicationCommit", "attesterCommit", "producerCommit"]) assert.match(text(manifest[field]), COMMIT)
  const reconstructed = buildLocalReleaseManifest(roots, manifest.inputs as LocalReleaseInputs, new Date(text(manifest.generatedAt)))
  // Re-run freshness at the verifier's clock as well, not only the signed clock.
  buildLocalReleaseManifest(roots, manifest.inputs as LocalReleaseInputs, now)
  equalJson(manifest, reconstructed, "Signed source, inventory, references or authority differ from retained evidence.")
  return reconstructed
}
/** Fresh ignored directory only; no existing directory/file is replaced. */
export function generateLocalReleaseKey(directory: string, repositoryRoot: string): { publicKeyFile: string; fingerprint: string } {
  const root = fs.realpathSync(repositoryRoot), target = path.resolve(directory), rel = path.relative(root, target)
  assert.ok(rel && !rel.startsWith("..") && !path.isAbsolute(rel), "Key directory must be inside the selected repository's ignored area.")
  assert.equal(fs.realpathSync(path.dirname(target)), path.dirname(target), "Key parents cannot redirect.")
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key]
  execFileSync("git", ["--no-replace-objects", "-C", root, "check-ignore", "--quiet", "--no-index", "--", rel], { env, stdio: "ignore" })
  assert.equal(execFileSync("git", ["--no-replace-objects", "-C", root, "--literal-pathspecs", "ls-files", "--", rel], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(), "", "Private key directory must contain no tracked source paths.")
  fs.mkdirSync(target, { mode: 0o700 })
  try {
    const pair = generateKeyPairSync("ed25519"), privateBytes = pair.privateKey.export({ format: "pem", type: "pkcs8" }), publicBytes = pair.publicKey.export({ format: "pem", type: "spki" })
    fs.writeFileSync(path.join(target, "private.pem"), privateBytes, { flag: "wx", mode: 0o600 })
    const publicKeyFile = path.join(target, "public.pem"); fs.writeFileSync(publicKeyFile, publicBytes, { flag: "wx", mode: 0o600 })
    return { publicKeyFile, fingerprint: localReleasePublicKeyFingerprint(Buffer.from(publicBytes)) }
  } catch (error) { fs.rmSync(target, { recursive: true }); throw error }
}
