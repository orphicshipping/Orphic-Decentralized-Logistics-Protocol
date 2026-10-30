import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { RELEASE_IMAGE_NAMES } from "../src/pilot/release-readiness"
import { IMAGE_OS_FAMILIES, IMAGE_OS_VERSIONS } from "../src/pilot/release-inventory"
import { verifyImageScanReports, type VerifiedImageScanReports } from "../src/pilot/image-scan-report"
import { readCompleteReleaseLock } from "../src/pilot/release-lock-file"
import { parseStrictJson } from "../src/pilot/strict-json"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "../src/pilot/release-source"
import { publishReleaseEvidence } from "../src/pilot/release-artifacts"
import { runLocalDocker, assertLocalReleaseImages } from "../src/pilot/local-docker"

async function main(): Promise<void> {
  const root = process.cwd()
  const { file: lockFile, sha256: originalLockDigest, lock } = readCompleteReleaseLock(root)
  const source = captureCleanReleaseSource(root), head = source.commit
  if (lock.source.dirty !== false || lock.source.commit !== head) {
    throw new Error("Image scanning requires a clean current-commit image lock.")
  }
  const scanner = "aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c"
  if (process.env.PILOT_TRIVY_IMAGE?.trim() && process.env.PILOT_TRIVY_IMAGE.trim() !== scanner) throw new Error("An unreviewed scanner cannot receive the Docker socket.")
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(lock.release) || lock.release.includes("..")) throw new Error("Invalid bounded release name.")
  const scannerId = inspectImage(scanner)
  const scannerVersion = runLocalDocker(["run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", scanner, "--version"]).trim()
  if (Buffer.byteLength(scannerVersion) > 16_384 || !/(?:^|\n)Version:\s*0\.76\.1(?:\s|$)/.test(scannerVersion)) throw new Error("The reviewed scanner did not report its exact supported version.")
  const lockedImages = assertLocalReleaseImages(lock.images)
  const reportParent = path.join(root, "deploy/pilot/reports", lock.release)
  fs.mkdirSync(reportParent, { recursive: true, mode: 0o700 })
  const reportRoot = fs.mkdtempSync(path.join(reportParent, "scan-"))
  const cacheRoot = path.join(os.tmpdir(), "idp-pilot-trivy-cache")
  fs.mkdirSync(reportRoot, { recursive: true, mode: 0o700 })
  fs.mkdirSync(cacheRoot, { recursive: true, mode: 0o700 })
  // Bootstrap or refresh through the same pinned scanner before recording the
  // advisory snapshot; every subsequent image must use that unchanged snapshot.
  runTrivy(scanner, cacheRoot, reportRoot, ["image", "--download-db-only"], true)
  const databaseBefore = await databaseIdentity(cacheRoot)
  const physicalScans = new Map<string, { osFamily: string; osVersion: string; verified: VerifiedImageScanReports; vulnerabilityReportSha256: string; sbomSha256: string }>()
  const images = RELEASE_IMAGE_NAMES.map((name) => {
    const prior = physicalScans.get(lockedImages[name])
    if (prior) {
      if (prior.osFamily !== IMAGE_OS_FAMILIES[name] || prior.osVersion !== IMAGE_OS_VERSIONS[name]) throw new Error("One physical image cannot claim conflicting OS identities.")
      return { name, image: lockedImages[name], ...prior.verified, vulnerabilityReportSha256: prior.vulnerabilityReportSha256, sbomSha256: prior.sbomSha256 }
    }
    const vulnerabilityReport = path.join(reportRoot, `${name}.vulnerabilities.json`)
    const sbom = path.join(reportRoot, `${name}.cdx.json`)
    const offline = ["--skip-db-update", "--skip-java-db-update", "--offline-scan", "--ignorefile", "/dev/null", "--ignore-unfixed=false"]
    runTrivy(scanner, cacheRoot, reportRoot, ["image", ...offline, "--scanners", "vuln", "--severity", "HIGH,CRITICAL", "--format", "json", "--output", `/reports/${path.basename(vulnerabilityReport)}`, lockedImages[name]])
    runTrivy(scanner, cacheRoot, reportRoot, ["image", ...offline, "--scanners", "vuln", "--format", "cyclonedx", "--output", `/reports/${path.basename(sbom)}`, lockedImages[name]])
    const verified = verifyImageScanReports(readReport(vulnerabilityReport), readReport(sbom), { imageId: lockedImages[name], osFamily: IMAGE_OS_FAMILIES[name], osVersion: IMAGE_OS_VERSIONS[name], architecture: "amd64" })
    const receipt = {
      name,
      image: lockedImages[name],
      ...verified,
      vulnerabilityReportSha256: digest(vulnerabilityReport),
      sbomSha256: digest(sbom),
    }
    physicalScans.set(lockedImages[name], { osFamily: IMAGE_OS_FAMILIES[name], osVersion: IMAGE_OS_VERSIONS[name], verified, vulnerabilityReportSha256: receipt.vulnerabilityReportSha256, sbomSha256: receipt.sbomSha256 })
    return receipt
  })
  const databaseAfter = await databaseIdentity(cacheRoot)
  if (JSON.stringify(databaseBefore) !== JSON.stringify(databaseAfter)) throw new Error("Advisory database changed during the release scan; rerun against one retained database identity.")
  assertReleaseSourceUnchanged(source)
  if (digest(lockFile) !== originalLockDigest || inspectImage(scanner) !== scannerId) throw new Error("Image lock or scanner changed during execution.")
  const blockerCount = images.reduce((total, image) => total + image.high + image.critical, 0)
  const evidence = {
    contract: "pilot.image-security-scan.v3",
    generatedAt: new Date().toISOString(),
    release: lock.release,
    sourceCommit: head,
    scanner: { image: scanner, id: scannerId, version: scannerVersion, upstreamCommit: "e713f67f7d54decdcd9b3132c9751833dcced698", severities: ["HIGH", "CRITICAL"], database: databaseAfter },
    images,
    physicalImageScans: physicalScans.size,
    blockerCount,
    reportDirectory: path.relative(root, reportRoot),
    sourceUnchangedAtCompletion: true,
    services: lock.services,
    imageLockSha256: originalLockDigest,
    limits: ["Complete declared artifact-role inventory; execution of every profile, signatures and recovery remain separate gates.", "Actual OS/version/lifecycle, language sections and SBOM inventory are bound; Julia package advisory support is not inferred.", "Known HIGH/CRITICAL advisory findings only; no general security or production authorization."],
    result: blockerCount === 0 ? "passed" : "blocked",
  }
  const evidencePath = publishReleaseEvidence({ root, release: lock.release, kind: "image-security-scan", evidence, output: process.argv[2], validateSource: () => {
    assertReleaseSourceUnchanged(source)
    if (digest(lockFile) !== originalLockDigest || inspectImage(scanner) !== scannerId) throw new Error("Image lock or scanner changed during evidence publication.")
  } })
  console.log(JSON.stringify({ contract: evidence.contract, images: images.length, blockerCount, evidencePath, result: evidence.result }))
  if (blockerCount > 0) throw new Error(`Image scan found ${blockerCount} HIGH or CRITICAL vulnerabilities.`)
}

function runTrivy(scanner: string, cacheRoot: string, reportRoot: string, args: string[], online = false): void {
  const uid = process.getuid?.(), gid = process.getgid?.()
  if (typeof uid !== "number" || typeof gid !== "number" || !Number.isSafeInteger(uid) || !Number.isSafeInteger(gid) || uid < 0 || gid < 0 || uid > 4_294_967_294 || gid > 4_294_967_294) {
    throw new Error("Image scanning requires a POSIX caller UID and GID; run it in the local Linux environment.")
  }
  for (const directory of [cacheRoot, reportRoot]) {
    const stat = fs.lstatSync(directory)
    if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o7777) !== 0o700) throw new Error("Scanner cache and report directories must be caller-owned private directories with mode 0700.")
  }
  const socket = fs.statSync("/var/run/docker.sock")
  if (!socket.isSocket() || !Number.isSafeInteger(socket.gid) || socket.gid < 0 || socket.gid > 4_294_967_294) throw new Error("Image scanning requires the managed local Docker socket and its POSIX group identity.")
  const socketGroup = socket.uid !== uid && socket.gid !== gid && (socket.mode & 0o002) === 0
    ? ["--group-add", String(socket.gid)] : []
  // Preserve the Docker client's configured container proxies; host aliases may not resolve inside containers.
  const networkArgs: string[] = online ? [] : ["--network", "none"]
  const caFile = (process.env.PILOT_SCAN_CA_FILE || process.env.PILOT_BUILD_CA_FILE)?.trim()
  if (caFile) {
    const absoluteCaFile = path.resolve(caFile)
    if (!fs.statSync(absoluteCaFile).isFile()) throw new Error(`Scanner CA path is not a file: ${absoluteCaFile}`)
    networkArgs.push(
      "--volume", `${absoluteCaFile}:/run/pilot-scanner-ca.pem:ro`,
      "--env", "SSL_CERT_FILE=/run/pilot-scanner-ca.pem",
    )
  }
  runLocalDocker([
    "run", "--rm",
    "--user", `${uid}:${gid}`, ...socketGroup, "--env", "HOME=/tmp",
    // Docker exports the reviewed Julia image (>1.3 GB) into scratch before analysis; retain a fixed 4 GiB ceiling.
    "--read-only", "--tmpfs", "/tmp:size=4294967296", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
    "--volume", "/var/run/docker.sock:/var/run/docker.sock",
    "--volume", `${cacheRoot}:/cache`,
    "--volume", `${reportRoot}:/reports`,
    ...networkArgs,
    scanner,
    "--cache-dir", "/cache",
    ...args,
  ], { stdio: "inherit" })
}

function digest(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex")
}

function readReport(file: string, bound = 64 * 1024 * 1024): unknown {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > bound) throw new Error("Missing, linked or oversized scan input.")
  return parseStrictJson(fs.readFileSync(file, "utf8"))
}

async function databaseIdentity(cacheRoot: string) {
  const directory = path.join(cacheRoot, "db"), metadataFile = path.join(directory, "metadata.json")
  const metadata = readReport(metadataFile, 16_384) as { Version?: unknown; UpdatedAt?: unknown; NextUpdate?: unknown; DownloadedAt?: unknown }
  const updated = typeof metadata.UpdatedAt === "string" ? Date.parse(metadata.UpdatedAt) : NaN, next = typeof metadata.NextUpdate === "string" ? Date.parse(metadata.NextUpdate) : NaN, now = Date.now()
  if (metadata.Version !== 2 || !Number.isFinite(updated) || updated > now + 300_000 || now - updated > 48 * 3600_000 || !Number.isFinite(next) || next <= now) throw new Error("Refresh the pinned scanner's advisory database before qualification.")
  const value = createHash("sha256")
  for await (const part of fs.createReadStream(path.join(directory, "trivy.db"))) value.update(part)
  return { ...metadata, metadataSha256: digest(metadataFile), databaseSha256: value.digest("hex") }
}

function inspectImage(image: string): string { return runLocalDocker(["image", "inspect", "--format", "{{.Id}}", image]).trim() }

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
