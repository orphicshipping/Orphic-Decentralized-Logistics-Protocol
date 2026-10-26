import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { isFoundationError, sha256 } from "../src/foundation/canonical"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { decodeNavigationFixture, navigationMayTransform } from "../src/platform/navigation"
import { groundTrackDisplay, propagateCovariance, retainElements, retainState } from "../src/platform/orbital"
import { applyAxisNormalize, deriveAnalytical, displayWebMercator, geoJsonPosition, preserveNative } from "../src/platform/spatial"
import { retainUtc } from "../src/platform/time-scale"
import { receipt, supersedeDependency } from "../src/platform/transformation-receipt"
import { foundation, repoRoot } from "./support"

test("terrestrial, GNSS, and orbital chains share the ledger and stay unadmitted", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spatial06-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  const workspace = LOCAL.workspace

  const native = preserveNative({
    id: "csrs-site",
    workspaceId: workspace,
    classification: "geographic",
    coordinates: [-82.4, 42.97],
    identifier: "NAD83(CSRS) v7",
    datum: "NAD83(CSRS)",
    realization: "NAD83(CSRS) v7",
    epoch: "2010.0",
    axisOrder: ["longitude", "latitude"],
    units: ["degree", "degree"],
    verticalReference: "CGVD2013",
    heightType: "CGVD2013",
    acquiredAt: "2026-10-24T22:00:00.000Z",
    uncertainty: "survey",
    uncertaintyBasis: "control",
  })
  fx.retainSpatial(LOCAL.tokens.ncp, native)
  const refused = deriveAnalytical(native, {
    id: "csrs-to-crs84",
    targetIdentifier: "OGC:CRS84",
    targetClass: "geographic",
    operation: "frame.nad83-csrs-to-crs84.v1",
    gridHashes: [],
  })
  fx.recordSpatialConversion(LOCAL.tokens.ncp, refused)
  const swappedSource = preserveNative({
    id: "epsg-point",
    workspaceId: workspace,
    classification: "geographic",
    coordinates: [42.97, -82.4],
    identifier: "EPSG:4326",
    datum: "WGS 84",
    axisOrder: ["latitude", "longitude"],
    units: ["degree", "degree"],
  })
  const swapped = applyAxisNormalize(swappedSource)
  assert.deepEqual(swapped.coordinates, [-82.4, 42.97])
  assert.equal(swapped.admission, "UNADMITTED")
  fx.retainSpatial(LOCAL.tokens.ncp, swappedSource)
  fx.retainSpatial(LOCAL.tokens.ncp, swapped)
  const shown = displayWebMercator(geoJsonPosition({
    id: "interchange",
    workspaceId: workspace,
    longitude: -82.4,
    latitude: 42.97,
  }))
  assert.equal(shown.groundDistance, false)
  assert.equal(shown.status, "derived")

  const time = retainUtc("2016-06-01T00:00:00Z")
  const bytes = Buffer.from(JSON.stringify({
    id: "rx-06",
    constellation: "GPS",
    signal: "L1 C/A",
    time,
    mode: "invalid",
    dop: "0.9",
    integrity: null,
    correctionAge: "90",
    stale: true,
    frame: "OGC:CRS84",
  }))
  const digest = sha256(bytes)
  fx.intake({
    token: LOCAL.tokens.ada,
    documentId: "src-gnss-rx-06",
    title: "GNSS fixture",
    bytes,
    mediaType: "application/json",
    acquisitionId: "acq-gnss-rx-06",
    permitId: LOCAL.permits.spec,
  })
  const decoded = decodeNavigationFixture(bytes, workspace)
  decoded.observation.retainedDigest = digest
  decoded.solution.retainedDigest = digest
  fx.retainDomainRecord(LOCAL.tokens.ncp, "navigation", decoded.observation)
  fx.retainDomainRecord(LOCAL.tokens.ncp, "navigation", decoded.solution)
  const gate = navigationMayTransform(decoded.solution)
  assert.equal(gate.allowed, false)
  fx.retainDomainRecord(LOCAL.tokens.ncp, "receipt", receipt({
    id: "gnss-refuse",
    workspaceId: workspace,
    inputId: decoded.solution.id,
    outputId: null,
    chain: ["navigation.metadata-check.v1"],
    implementation: "gnss-adapter.v1",
    dependencyDigests: [digest],
    coverage: time.coverage,
    errorAssumption: "DOP is not a position-error bound.",
    result: "refused",
    refusal: gate.reason,
  }))

  const elements = retainElements({
    id: "tle-06",
    workspaceId: workspace,
    epochEncoding: "16001.50000000",
    frame: "TEME",
    propagator: "SGP4",
    line1: "1 25544U 98067A   16001.50000000  .00016717  00000-0  10270-3 0  9005",
    line2: "2 25544  51.6435 185.2760 0006873  86.5390 273.6540 15.54838777  9010",
    retainedDigest: digest,
  })
  fx.retainDomainRecord(LOCAL.tokens.ncp, "orbital", elements)
  const state = retainState({
    id: "state-06",
    workspaceId: workspace,
    origin: "geocenter",
    frame: "ITRF2020",
    convention: "body-fixed",
    position: [6_378_137, 0, 0],
    velocity: [0, 0, 0],
    positionUnit: "metre",
    velocityUnit: "metre-per-second",
    epoch: "2016-06-01T00:00:00Z",
    timeScale: "UTC",
    covariance: "UNKNOWN",
    status: "measured",
    model: null,
    validity: null,
    retainedDigest: digest,
  })
  fx.retainDomainRecord(LOCAL.tokens.ncp, "orbital", state)
  assert.equal(groundTrackDisplay(state).navigational, false)
  const propagated = propagateCovariance(
    { values: [1, 0.2, 0, 0.2, 1, 0, 0, 0, 1], preservedCorrelation: true },
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  )
  assert.equal(propagated.values[1], 0.2)

  const prior = receipt({
    id: "pin-1",
    workspaceId: workspace,
    inputId: native.id,
    outputId: "derived-old",
    chain: ["frame.nad83-csrs-to-crs84.v1"],
    implementation: "planner.v1",
    dependencyDigests: ["grid-a"],
    coverage: "Canada",
    errorAssumption: "Grid pin.",
    result: "refused",
    refusal: "PROJ is not installed.",
  })
  const next = supersedeDependency(prior, "grid-b")
  fx.retainDomainRecord(LOCAL.tokens.ncp, "receipt", prior)
  fx.retainDomainRecord(LOCAL.tokens.ncp, "receipt", next.next)
  assert.deepEqual(next.recompute, ["derived-old"])
  assert.equal(fx.fold().transformationReceipts.get("pin-1")?.historical, true)

  fx.publishUntilCurrent(LOCAL.tokens.ada)
  const authoritative = fx.retrieve(LOCAL.tokens.ada, { text: "csrs-site", mode: "authoritative" })
  assert.equal(authoritative.discriminant, "admitted-assertion")
  assert.equal(authoritative.hits.length, 0)
  const report = fx.spatialReport(LOCAL.tokens.ada)
  assert.equal(report.authoritative, false)
  assert.equal(report.navigation.length, 2)
  assert.equal(report.orbital.length, 2)
  assert.ok(report.receipts.length >= 2)
  assert.equal(fx.journal.getBlob(digest).equals(bytes), true)

  const reopened = foundation(root)
  assert.equal(reopened.fold().transformationReceipts.get("pin-1")?.inputId, "csrs-site")
  fx.revokeRight(LOCAL.tokens.ada, "right.ada.read")
  assert.throws(
    () => fx.spatialReport(LOCAL.tokens.ada),
    (error: unknown) => isFoundationError(error) && error.code === "forbidden",
  )
})
