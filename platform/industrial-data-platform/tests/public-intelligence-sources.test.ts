import assert from "node:assert/strict"
import test from "node:test"
import { publicIntelligenceSourceCatalog } from "../src/platform/public-intelligence-sources"

test("source discovery retains access, product limits and rights evidence without activating sources", () => {
  const catalog = publicIntelligenceSourceCatalog()
  assert.equal(catalog.sources.length, 26)
  assert.equal(new Set(catalog.sources.map(s => s.id)).size, 26)
  assert.equal(catalog.authority, "DESCRIPTIVE_MANIFEST")
  assert.equal(catalog.sourceRightsAdmitted, false)
  assert.equal(catalog.executionAuthorized, false)
  assert.equal(catalog.scheduledAcquisitionEnabled, false)
  assert.equal(catalog.accountCreationAuthorized, false)
  for (const source of catalog.sources) {
    assert.equal(source.scheduledAcquisitionEnabled, false)
    for (const reference of source.references) {
      assert.ok(reference.url?.startsWith("https://"))
      assert.match(reference.sha256 ?? "", /^[a-f0-9]{64}$/)
      assert.equal(reference.scope, "DOCUMENTATION_OR_SMALL_METADATA_NOT_PRODUCT_QUALIFICATION")
    }
  }
  assert.deepEqual(catalog.sources.filter(s => s.captureStatus === "ONE_SHOT_DRAFT_ONLY").map(s => s.id), ["noaa.swpc.planetary-kp"])
})

test("account approval holds SAR and requester-pays access even when mirrors are public", () => {
  const catalog = publicIntelligenceSourceCatalog()
  assert.deepEqual(catalog.sources.filter(s => s.accountApprovalRequired).map(s => s.id).sort(), ["nisar-sar", "radarsat-constellation-eodms", "sentinel-1-sar", "usgs-3dep-raw-laz"].sort())
  for (const source of catalog.sources.filter(s => s.accountApprovalRequired)) assert.equal(source.captureStatus, "HELD_USER_ACCOUNT_APPROVAL")
  assert.match(catalog.sources.find(s => s.id === "nrcan-cacs")!.access, /ANONYMOUS_RINEX_DOWNLOAD_NOT_ESTABLISHED/)
  assert.match(catalog.sources.find(s => s.id === "usgs-3dep")!.limits.join(" "), /EPT|ept/)
})

test("cross-checks remain quantity/support aware and road deliverables select the NRN edition explicitly", () => {
  const catalog = publicIntelligenceSourceCatalog(), ids = new Set(catalog.sources.map(s => s.id))
  for (const check of catalog.crossChecks) for (const id of check.sources) assert.ok(ids.has(id), id)
  assert.match(catalog.crossChecks.find(c => c.id === "ice")!.rule, /derive from CIS\/USNIC/)
  assert.match(catalog.crossChecks.find(c => c.id === "border-flow")!.rule, /not interchangeable/)
  assert.match(catalog.crossChecks.find(c => c.id === "position-integrity")!.rule, /No combination alone diagnoses/)
  assert.equal(catalog.deliverablePolicy.preferredCanadianRoadSource, "canada-national-road-network")
  assert.equal(catalog.deliverablePolicy.automaticReplacementOfExistingMaps, false)
  assert.equal(catalog.privacy.carrierScope, "COMPANY_LEVEL_ONLY")
  assert.equal(catalog.privacy.maritimeScope, "VESSEL_ASSET_ONLY")
  assert.equal(catalog.privacy.crewScoringAllowed, false)
})

test("a caller cannot mutate the fixed server-side access and approval policy", () => {
  const first = publicIntelligenceSourceCatalog()
  first.sources[0].captureStatus = "client-asserted"
  first.sources[0].references.length = 0
  const second = publicIntelligenceSourceCatalog()
  assert.notEqual(second.sources[0].captureStatus, "client-asserted")
  assert.ok(second.sources[0].references.length > 0)
  assert.equal(second.sourceRightsAdmitted, false)
})
