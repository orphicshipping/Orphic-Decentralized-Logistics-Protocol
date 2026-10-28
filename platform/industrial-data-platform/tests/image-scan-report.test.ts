import assert from "node:assert/strict"
import test from "node:test"
import { verifyImageScanReports, type ImageScanExpectation } from "../src/pilot/image-scan-report"

const imageId = `sha256:${"a".repeat(64)}`
const otherImageId = `sha256:${"b".repeat(64)}`
const imageProperty = { name: "aquasecurity:trivy:ImageID", value: imageId }

function fixture(osFamily: "debian" | "alpine" = "debian") {
  return {
    vulnerability: {
      SchemaVersion: 2, ArtifactType: "container_image", ArtifactName: imageId,
      Metadata: { ImageID: imageId, ImageConfig: { os: "linux", architecture: "amd64" }, OS: { Family: osFamily, Name: osFamily === "debian" ? "13.7" : "3.24.2" } },
      Results: [{ Class: "os-pkgs", Type: osFamily, Target: `${imageId} (${osFamily})` }, { Class: "lang-pkgs", Type: "node-pkg", Target: "Node.js", Vulnerabilities: null }],
    },
    sbom: {
      bomFormat: "CycloneDX", specVersion: "1.6",
      metadata: { component: { type: "container", name: imageId, properties: [imageProperty] } },
      components: [{ type: "operating-system", name: osFamily }, { type: "library", name: "node" }],
    },
    expected: { imageId, osFamily, osVersion: osFamily === "debian" ? "13.7" : "3.24.2", architecture: "amd64" } as ImageScanExpectation,
  }
}

function change(root: unknown, keys: string[], value: unknown) {
  let target = root as Record<string, unknown>
  for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>
  target[keys[keys.length - 1]] = value
}

function finding(severity: unknown = "HIGH", id: unknown = "CVE-2026-10000") {
  return { Severity: severity, VulnerabilityID: id, PkgName: "synthetic-package", InstalledVersion: "1.2.3" }
}

function verify(input: ReturnType<typeof fixture>) { return verifyImageScanReports(input.vulnerability, input.sbom, input.expected) }

test("valid Debian and Alpine container reports accept supported CycloneDX versions and legitimate absent/null findings", () => {
  for (const osFamily of ["debian", "alpine"] as const) for (const version of ["1.4", "1.5", "1.6", "1.7"]) {
    const input = fixture(osFamily); input.sbom.specVersion = version
    const before = structuredClone(input)
    assert.deepEqual(verify(input), { high: 0, critical: 0, vulnerabilityIds: [], coverage: { osResults: 1, languageResults: 1, sbomComponents: 2 } })
    assert.deepEqual(input, before, "Validation must not modify retained reports.")
  }
})

test("finding counts retain every package record while blocking IDs are sorted and deduplicated", () => {
  const input = fixture()
  change(input, ["vulnerability", "Results", "0", "Vulnerabilities"], [finding("HIGH", "CVE-Z"), finding("CRITICAL", "CVE-A"), finding("HIGH", "CVE-Z"), finding("MEDIUM", "CVE-M"), finding("LOW", "CVE-L")])
  assert.deepEqual(verify(input), { high: 2, critical: 1, vulnerabilityIds: ["CVE-A", "CVE-Z"], coverage: { osResults: 1, languageResults: 1, sbomComponents: 2 } })
})

test("an OS-only image can have zero language results without inventing coverage", () => {
  const input = fixture("alpine")
  change(input, ["vulnerability", "Results"], [input.vulnerability.Results[0]])
  assert.equal(verify(input).coverage.languageResults, 0)
})

test("absent, non-container or mismatched report identities are refused", () => {
  const cases: Array<[string[], unknown]> = [
    [["vulnerability"], undefined], [["vulnerability"], null], [["vulnerability"], []], [["vulnerability"], {}],
    [["vulnerability", "SchemaVersion"], "2"], [["vulnerability", "SchemaVersion"], undefined], [["vulnerability", "ArtifactType"], "filesystem"],
    [["vulnerability", "ArtifactName"], otherImageId], [["vulnerability", "Metadata"], null], [["vulnerability", "Metadata", "ImageID"], otherImageId],
    [["expected", "imageId"], "mutable:latest"], [["expected", "imageId"], `sha256:${"0".repeat(64)}`],
  ]
  for (const [keys, value] of cases) {
    const input = fixture(); change(input, keys, value)
    assert.throws(() => verify(input), /Invalid image scan reports:/, keys.join("."))
  }
})

test("unknown or incomplete platform and operating-system identities cannot pass", () => {
  const cases: Array<[string[], unknown]> = [
    [["vulnerability", "Metadata", "ImageConfig"], undefined], [["vulnerability", "Metadata", "ImageConfig", "os"], "windows"],
    [["vulnerability", "Metadata", "ImageConfig", "architecture"], "arm64"], [["vulnerability", "Metadata", "OS"], {}],
    [["vulnerability", "Metadata", "OS", "Family"], "ubuntu"], [["vulnerability", "Metadata", "OS", "Name"], ""],
    [["vulnerability", "Metadata", "OS", "Name"], "  "], [["expected", "osFamily"], "unknown"], [["expected", "architecture"], "arm64"],
    [["vulnerability", "Metadata", "OS", "Name"], "99"], [["expected", "osVersion"], undefined],
    [["vulnerability", "Metadata", "OS", "EOSL"], true], [["vulnerability", "Metadata", "OS", "EOSL"], "false"],
    [["vulnerability", "Metadata", "OS", "EOSL"], null],
  ]
  for (const [keys, value] of cases) {
    const input = fixture(); change(input, keys, value)
    assert.throws(() => verify(input), /Invalid image scan reports:/, keys.join("."))
  }
})

test("missing, empty, malformed or OS-free Results never become zero-findings receipts", () => {
  const cases: unknown[] = [undefined, null, [], {}, "[]", [null], [undefined], [{ Class: "lang-pkgs", Type: "node-pkg", Target: "Node.js" }], Array(10_001).fill({ Class: "os-pkgs", Type: "debian", Target: imageId })]
  for (const value of cases) {
    const input = fixture(); change(input, ["vulnerability", "Results"], value)
    assert.throws(() => verify(input), /Invalid image scan reports:/)
  }
})

test("result class, target and OS type must identify a supported reported scope", () => {
  for (const [key, value] of [["Class", undefined], ["Class", "unknown"], ["Type", "alpine"], ["Type", ""], ["Target", null], ["Target", " "]] as const) {
    const input = fixture(); change(input, ["vulnerability", "Results", "0", key], value)
    assert.throws(() => verify(input), /Invalid image scan reports:/)
  }
})

test("malformed vulnerability arrays and entries are refused even on nonblocking scopes", () => {
  const invalid: unknown[] = [{}, "", 0, false, [null], [undefined], ["finding"], Array(100_001).fill(finding())]
  for (const value of invalid) {
    const input = fixture(); change(input, ["vulnerability", "Results", "1", "Vulnerabilities"], value)
    assert.throws(() => verify(input), /Invalid image scan reports:/)
  }
})

test("missing, unknown and malformed severity values cannot disappear from blocker counts", () => {
  for (const severity of [undefined, null, "UNKNOWN", "SEVERE", "high", 3, "", "HIGH\n"]) {
    const input = fixture(), item = finding(); change(item, ["Severity"], severity)
    change(input, ["vulnerability", "Results", "0", "Vulnerabilities"], [item])
    assert.throws(() => verify(input), /Invalid image scan reports:/)
  }
})

test("vulnerability IDs, package names and installed versions are required for every severity", () => {
  for (const key of ["VulnerabilityID", "PkgName", "InstalledVersion"]) for (const value of [undefined, null, "", " ", 0, {}, "bad\u0000value"]) {
    const input = fixture(), item = finding("LOW"); change(item, [key], value)
    change(input, ["vulnerability", "Results", "0", "Vulnerabilities"], [item])
    assert.throws(() => verify(input), /Invalid image scan reports:/, key)
  }
  for (const id of ["CVE with spaces", "A".repeat(513)]) {
    const input = fixture(); change(input, ["vulnerability", "Results", "0", "Vulnerabilities"], [finding("HIGH", id)])
    assert.throws(() => verify(input), /Invalid image scan reports:/)
  }
})

test("the total vulnerability bound applies across result arrays", () => {
  const input = fixture()
  for (const index of ["0", "1"]) change(input, ["vulnerability", "Results", index, "Vulnerabilities"], Array(50_001).fill(finding("LOW")))
  assert.throws(() => verify(input), /total vulnerability bound/)
})

test("SBOM headers, container identity and required metadata must match the expected image", () => {
  const cases: Array<[string[], unknown]> = [
    [["sbom"], null], [["sbom"], []], [["sbom"], {}], [["sbom", "bomFormat"], "SPDX"],
    [["sbom", "specVersion"], "1.3"], [["sbom", "specVersion"], 1.6], [["sbom", "metadata"], null],
    [["sbom", "metadata", "component"], []], [["sbom", "metadata", "component", "type"], "application"],
    [["sbom", "metadata", "component", "name"], otherImageId],
  ]
  for (const [keys, value] of cases) {
    const input = fixture(); change(input, keys, value)
    assert.throws(() => verify(input), /Invalid image scan reports:/, keys.join("."))
  }
})

test("SBOM image properties must contain exactly one unambiguous matching image ID", () => {
  const cases: unknown[] = [
    undefined, null, {}, [], [null], [{ value: imageId }], [{ name: "unrelated", value: imageId }],
    [{ ...imageProperty, value: otherImageId }], [imageProperty, imageProperty], [imageProperty, { ...imageProperty, value: otherImageId }],
    [{ ...imageProperty, value: null }], Array(10_001).fill(imageProperty),
  ]
  for (const value of cases) {
    const input = fixture(); change(input, ["sbom", "metadata", "component", "properties"], value)
    assert.throws(() => verify(input), /Invalid image scan reports:/)
  }
  const input = fixture()
  change(input, ["sbom", "metadata", "component", "properties"], [imageProperty, { name: "aquasecurity:trivy:DiffID", value: "layer-a" }, { name: "aquasecurity:trivy:DiffID", value: "layer-b" }])
  assert.equal(verify(input).coverage.sbomComponents, 2, "Repeated layer properties are valid; duplicate image identities are not.")
})

test("SBOM inventory must be nonempty, bounded and contain valid named components", () => {
  const cases: unknown[] = [undefined, null, {}, [], [null], [{}], [{ type: "library" }], [{ type: "invented", name: "lib" }], [{ type: "library", name: "" }], Array(100_001).fill({ type: "library", name: "lib" })]
  for (const value of cases) {
    const input = fixture(); change(input, ["sbom", "components"], value)
    assert.throws(() => verify(input), /Invalid image scan reports:/)
  }
})
