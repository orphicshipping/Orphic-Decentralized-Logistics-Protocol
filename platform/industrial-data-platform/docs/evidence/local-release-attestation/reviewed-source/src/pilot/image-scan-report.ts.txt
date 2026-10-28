const IMAGE_ID = /^sha256:[a-f0-9]{64}$/
const IMAGE_PROPERTY = "aquasecurity:trivy:ImageID"
const MAX_RESULTS = 10_000
const MAX_VULNERABILITIES = 100_000
const MAX_COMPONENTS = 100_000
const MAX_PROPERTIES = 10_000
const SEVERITIES = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"])
const COMPONENT_TYPES = new Set([
  "application", "framework", "library", "container", "platform", "operating-system",
  "device", "device-driver", "firmware", "file", "machine-learning-model", "data", "cryptographic-asset",
])

export type ImageScanExpectation = { imageId: string; osFamily: "debian" | "alpine"; osVersion: string; architecture: "amd64" }
export type VerifiedImageScanReports = {
  high: number; critical: number; vulnerabilityIds: string[]
  coverage: { osResults: number; languageResults: number; sbomComponents: number }
}

function invalid(field: string): never {
  throw new Error(`Invalid image scan reports: ${field}.`)
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(field)
  return value as Record<string, unknown>
}

function array(value: unknown, field: string, maximum: number, minimum = 0): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) invalid(field)
  return value
}

function text(value: unknown, field: string, maximum = 4096): string {
  if (typeof value !== "string" || !value.length || value.length > maximum || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) invalid(field)
  return value
}

/** Validate report identity and reported inventory before counting findings.
 * Coverage counts are reported scopes, not a claim that every language has an
 * advisory database. Parsing bounds, scanner/DB provenance and release policy
 * remain caller responsibilities. This function never grants release authority.
 */
export function verifyImageScanReports(vulnerability: unknown, sbom: unknown, expected: ImageScanExpectation): VerifiedImageScanReports {
  if (!expected || typeof expected.imageId !== "string" || !IMAGE_ID.test(expected.imageId) || expected.imageId === `sha256:${"0".repeat(64)}` || !["debian", "alpine"].includes(expected.osFamily) || expected.architecture !== "amd64") invalid("expected image or platform")
  if (typeof expected.osVersion !== "string" || !/^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(expected.osVersion)) invalid("expected OS version")
  const report = object(vulnerability, "vulnerability report")
  if (report.SchemaVersion !== 2 || report.ArtifactType !== "container_image") invalid("vulnerability schema or artifact type")
  if (report.ArtifactName !== expected.imageId) invalid("vulnerability artifact identity")
  const metadata = object(report.Metadata, "vulnerability metadata")
  if (metadata.ImageID !== expected.imageId) invalid("vulnerability image identity")
  const config = object(metadata.ImageConfig, "image configuration")
  if (config.os !== "linux" || config.architecture !== expected.architecture) invalid("image platform")
  const os = object(metadata.OS, "operating system")
  if (os.Family !== expected.osFamily) invalid("operating system family")
  if (text(os.Name, "operating system name") !== expected.osVersion) invalid("operating system version")
  if (Object.hasOwn(os, "EOSL") && os.EOSL !== false) invalid("end-of-life or ambiguous operating-system support")

  let high = 0, critical = 0, osResults = 0, languageResults = 0, vulnerabilityCount = 0
  const vulnerabilityIds = new Set<string>()
  for (const value of array(report.Results, "vulnerability Results", MAX_RESULTS, 1)) {
    const result = object(value, "vulnerability result")
    text(result.Target, "result target")
    const type = text(result.Type, "result type")
    if (result.Class === "os-pkgs") {
      if (type !== expected.osFamily) invalid("OS result type")
      osResults++
    } else if (result.Class === "lang-pkgs") languageResults++
    else invalid("result class")
    // Trivy legitimately omits Vulnerabilities (or emits null) for a scanned
    // scope with no findings; absent Results is never equivalent to that case.
    if (result.Vulnerabilities === undefined || result.Vulnerabilities === null) continue
    const findings = array(result.Vulnerabilities, "result Vulnerabilities", MAX_VULNERABILITIES)
    vulnerabilityCount += findings.length
    if (vulnerabilityCount > MAX_VULNERABILITIES) invalid("total vulnerability bound")
    for (const finding of findings) {
      const item = object(finding, "vulnerability finding")
      const severity = text(item.Severity, "vulnerability severity", 16)
      if (!SEVERITIES.has(severity)) invalid("unknown vulnerability severity")
      const id = text(item.VulnerabilityID, "vulnerability ID", 512)
      if (/\s/.test(id)) invalid("vulnerability ID")
      text(item.PkgName, "vulnerability package name")
      text(item.InstalledVersion, "vulnerability installed version")
      if (severity === "HIGH") high++
      if (severity === "CRITICAL") critical++
      if (severity === "HIGH" || severity === "CRITICAL") vulnerabilityIds.add(id)
    }
  }
  if (!osResults) invalid("missing OS package coverage")

  const bom = object(sbom, "SBOM")
  if (bom.bomFormat !== "CycloneDX" || !["1.4", "1.5", "1.6", "1.7"].includes(text(bom.specVersion, "SBOM spec version", 16))) invalid("SBOM format or supported spec")
  const container = object(object(bom.metadata, "SBOM metadata").component, "SBOM image component")
  if (container.type !== "container" || container.name !== expected.imageId) invalid("SBOM container identity")
  let imageProperties = 0
  for (const value of array(container.properties, "SBOM image properties", MAX_PROPERTIES, 1)) {
    const property = object(value, "SBOM image property")
    const name = text(property.name, "SBOM property name")
    if (typeof property.value !== "string" || property.value.length > 65_536) invalid("SBOM property value")
    if (name === IMAGE_PROPERTY) {
      imageProperties++
      if (property.value !== expected.imageId) invalid("SBOM image property identity")
    }
  }
  if (imageProperties !== 1) invalid("missing or duplicate SBOM image ID property")
  const components = array(bom.components, "SBOM components", MAX_COMPONENTS, 1)
  for (const value of components) {
    const component = object(value, "SBOM inventory component")
    if (!COMPONENT_TYPES.has(text(component.type, "SBOM component type", 64))) invalid("SBOM component type")
    text(component.name, "SBOM component name")
  }
  return { high, critical, vulnerabilityIds: [...vulnerabilityIds].sort(), coverage: { osResults, languageResults, sbomComponents: components.length } }
}
