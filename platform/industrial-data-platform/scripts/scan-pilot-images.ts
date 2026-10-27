import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"

type ImageName = "app" | "node" | "python" | "rust" | "julia" | "twin"
type ImageLock = {
  contract: string
  release: string
  source: { commit: string; dirty: boolean }
  images: Record<ImageName, string>
}

function main(): void {
  const root = process.cwd()
  const lock = JSON.parse(fs.readFileSync(path.join(root, "deploy/pilot/image-lock.json"), "utf8")) as ImageLock
  const head = git(root, ["rev-parse", "HEAD"])
  if (lock.contract !== "pilot.image-lock.v1" || lock.source.dirty || lock.source.commit !== head || git(root, ["status", "--porcelain"])) {
    throw new Error("Image scanning requires a clean current-commit image lock.")
  }
  const scanner = process.env.PILOT_TRIVY_IMAGE?.trim() || "aquasec/trivy:0.67.2@sha256:e2b22eac59c02003d8749f5b8d9bd073b62e30fefaef5b7c8371204e0a4b0c08"
  const reportRoot = path.join(root, "deploy/pilot/reports", lock.release)
  const cacheRoot = path.join(os.tmpdir(), "idp-pilot-trivy-cache")
  fs.mkdirSync(reportRoot, { recursive: true, mode: 0o700 })
  fs.mkdirSync(cacheRoot, { recursive: true, mode: 0o700 })
  const names: ImageName[] = ["app", "node", "python", "rust", "julia", "twin"]
  const images = names.map((name) => {
    const vulnerabilityReport = path.join(reportRoot, `${name}.vulnerabilities.json`)
    const sbom = path.join(reportRoot, `${name}.cdx.json`)
    runTrivy(scanner, cacheRoot, reportRoot, ["image", "--scanners", "vuln", "--severity", "HIGH,CRITICAL", "--format", "json", "--output", `/reports/${path.basename(vulnerabilityReport)}`, lock.images[name]])
    runTrivy(scanner, cacheRoot, reportRoot, ["image", "--scanners", "vuln", "--format", "cyclonedx", "--output", `/reports/${path.basename(sbom)}`, lock.images[name]])
    const parsed = JSON.parse(fs.readFileSync(vulnerabilityReport, "utf8")) as { Results?: Array<{ Vulnerabilities?: Array<{ Severity?: string; VulnerabilityID?: string }> }> }
    const vulnerabilities = (parsed.Results ?? []).flatMap((result) => result.Vulnerabilities ?? [])
    const high = vulnerabilities.filter((item) => item.Severity === "HIGH")
    const critical = vulnerabilities.filter((item) => item.Severity === "CRITICAL")
    return {
      name,
      image: lock.images[name],
      high: high.length,
      critical: critical.length,
      vulnerabilityIds: [...new Set([...critical, ...high].map((item) => item.VulnerabilityID).filter((id): id is string => Boolean(id)))].sort(),
      vulnerabilityReportSha256: digest(vulnerabilityReport),
      sbomSha256: digest(sbom),
    }
  })
  const blockerCount = images.reduce((total, image) => total + image.high + image.critical, 0)
  const scannerId = execFileSync("docker", ["image", "inspect", "--format", "{{.Id}}", scanner], { encoding: "utf8" }).trim()
  const evidence = {
    contract: "pilot.image-security-scan.v1",
    generatedAt: new Date().toISOString(),
    release: lock.release,
    sourceCommit: head,
    scanner: { image: scanner, id: scannerId, severities: ["HIGH", "CRITICAL"] },
    images,
    blockerCount,
    reportDirectory: path.relative(root, reportRoot),
    result: blockerCount === 0 ? "passed" : "blocked",
  }
  const evidencePath = path.resolve(root, process.argv[2] || "evidence/pilot-image-security-scan.json")
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`)
  console.log(JSON.stringify({ contract: evidence.contract, images: images.length, blockerCount, evidencePath, result: evidence.result }))
  if (blockerCount > 0) throw new Error(`Image scan found ${blockerCount} HIGH or CRITICAL vulnerabilities.`)
}

function runTrivy(scanner: string, cacheRoot: string, reportRoot: string, args: string[]): void {
  const networkArgs: string[] = []
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"]) {
    if (process.env[name]?.trim()) networkArgs.push("--env", name)
  }
  const caFile = (process.env.PILOT_SCAN_CA_FILE || process.env.PILOT_BUILD_CA_FILE)?.trim()
  if (caFile) {
    const absoluteCaFile = path.resolve(caFile)
    if (!fs.statSync(absoluteCaFile).isFile()) throw new Error(`Scanner CA path is not a file: ${absoluteCaFile}`)
    networkArgs.push(
      "--volume", `${absoluteCaFile}:/run/pilot-scanner-ca.pem:ro`,
      "--env", "SSL_CERT_FILE=/run/pilot-scanner-ca.pem",
    )
  }
  execFileSync("docker", [
    "run", "--rm",
    "--volume", "/var/run/docker.sock:/var/run/docker.sock",
    "--volume", `${cacheRoot}:/root/.cache/trivy`,
    "--volume", `${reportRoot}:/reports`,
    ...networkArgs,
    scanner,
    ...args,
  ], { stdio: "inherit" })
}

function git(root: string, args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
}

function digest(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex")
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
