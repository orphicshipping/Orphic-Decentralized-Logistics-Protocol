import assert from "node:assert/strict"
import test from "node:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { compareHeldOut } from "../src/commerce/held-out"
import { isFoundationError } from "../src/foundation/canonical"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { datumShift } from "../src/platform/datum-shift"
import { decideIdentity } from "../src/platform/identity"
import { acquireLiveReceiver, residualErrorBound } from "../src/platform/navigation"
import {
  groundTrackDisplay,
  interpolateStates,
  propagateElements,
  propagateTo,
  retainElements,
  retainState,
} from "../src/platform/orbital"
import { operatorReplaySchedule } from "../src/platform/schedule"
import { announcementAuthorizesCoverage, loadSpatialPins, verifyArtifactDirectory } from "../src/platform/spatial-artifacts"
import { dispatchSibling, probeSibling } from "../src/platform/siblings"
import { foundation, repoRoot } from "./support"

test("pinned leap files match the fetcher and authorize coverage through 1 Jan 2027", () => {
  const script = fs.readFileSync(path.join(repoRoot, "scripts/fetch-spatial-artifacts.py"), "utf8")
  const pins = loadSpatialPins(path.join(repoRoot, "tools/fetch_spatial_dependencies.py"))
  const copies = verifyArtifactDirectory(path.join(repoRoot, "evidence/spatial-pins"), pins.filter((pin) => pin.file === "tai-utc.dat" || pin.file.endsWith(".html")))
  const tai = copies.find((item) => item.file === "tai-utc.dat")
  const announcement = copies.find((item) => item.file === "usno-leap-second-announcement.html")
  assert.equal(tai?.matches, true)
  assert.equal(announcement?.matches, true)
  assert.equal(pins.length, 15)
  assert.ok(script.includes(tai?.sha256 ?? "missing"))
  assert.ok(script.includes(announcement?.sha256 ?? "missing"))
  const html = fs.readFileSync(path.join(repoRoot, "evidence/spatial-pins/usno-leap-second-announcement.html"), "utf8")
  assert.equal(announcementAuthorizesCoverage(html), true)
  const cacheDir = path.join(repoRoot, "artifacts/spatial-dependencies")
  if (fs.existsSync(cacheDir)) {
    const downloaded = verifyArtifactDirectory(cacheDir, pins)
    for (const item of downloaded) {
      if (item.present) assert.equal(item.matches, true)
    }
  }
})

test("the four families stay an operator replay and identity issues only an opaque local id", () => {
  const schedule = operatorReplaySchedule("ws-source-qualification")
  assert.equal(schedule.continuous, false)
  assert.equal(schedule.admission, "REFUSED")
  assert.equal(schedule.corpus, "unadmitted")
  assert.deepEqual(schedule.families, ["fmcsa-company-census", "eia-weekly-diesel", "wb-pink-sheet", "cftc-cot"])
  const named = decideIdentity({
    basis: "name",
    workspaceId: "ws-source-qualification",
    sourceId: "fmcsa-company-census",
    left: candidate("a", "usdot:80806", "ACME"),
    right: candidate("b", "usdot:90909", "ACME TRANSPORT"),
  })
  assert.equal(named.decision, "REFUSED")
  assert.equal(named.canonicalId, null)
  const issued = decideIdentity({
    basis: "issuer-assigned-key",
    workspaceId: "ws-source-qualification",
    sourceId: "fmcsa-company-census",
    left: candidate("a", "usdot:80806", "ACME"),
    right: candidate("b", "usdot:80806", "ACME TRANSPORT"),
  })
  assert.equal(issued.decision, "ISSUED")
  assert.equal(issued.admission, "UNADMITTED")
  assert.equal(issued.productionIdentity, false)
  assert.match(issued.canonicalId ?? "", /^entity\.local\.[a-f0-9]{24}$/)
  assert.equal((issued.canonicalId ?? "").includes("80806"), false)
  assert.equal((issued.canonicalId ?? "").toLowerCase().includes("acme"), false)
  const labeled = decideIdentity({
    basis: "issuer-assigned-key",
    workspaceId: "ws-source-qualification",
    sourceId: "fmcsa-company-census",
    left: candidate("a", "usdot:80806", "usdot:80806"),
    right: candidate("b", "usdot:80806", "other"),
  })
  assert.equal(labeled.canonicalId, null)
})

test("a national datum is not shifted and a synthetic Helmert is", () => {
  assert.throws(
    () => datumShift([0, 0, 0], {
      sourceFrame: "NAD83(CSRS)",
      targetFrame: "OGC:CRS84",
      epoch: "2010.0",
      translationMetres: [1, 0, 0],
      rotationArcSeconds: [0, 0, 0],
      scalePartsPerBillion: 0,
      citation: "not a grid",
    }),
    (error: unknown) => isFoundationError(error) && error.code === "grid-absent",
  )
  const shifted = datumShift([0, 0, 0], {
    sourceFrame: "synthetic-frame:left",
    targetFrame: "synthetic-frame:right",
    epoch: "2010.0",
    translationMetres: [1, 0, 0],
    rotationArcSeconds: [0, 0, 0],
    scalePartsPerBillion: 0,
    citation: "fixture parameters",
  })
  assert.deepEqual(shifted.position, [1, 0, 0])
  assert.equal(shifted.proj, false)
  assert.equal(shifted.grid, false)
  assert.equal(shifted.verifiedNationalRealization, false)
})

test("GNSS live capture stays refused and a residual bound needs an independent set", () => {
  const live = acquireLiveReceiver()
  assert.equal(live.status, "refused")
  assert.equal(live.positionErrorBound, null)
  const shared = residualErrorBound({
    solutionDigest: "sha256:aa",
    calibrationDigest: "sha256:aa",
    residualsMetres: [1, 1, 1],
    independentOfSolution: true,
  })
  assert.equal(shared.verified, false)
  assert.equal(shared.metres, null)
  const bound = residualErrorBound({
    solutionDigest: "sha256:aa",
    calibrationDigest: "sha256:bb",
    residualsMetres: [3, 0, 0],
    independentOfSolution: true,
  })
  assert.equal(bound.verified, true)
  assert.equal(bound.surveyAuthority, false)
  assert.ok(Math.abs((bound.metres ?? 0) - Math.sqrt(3)) < 1e-12)
})

test("orbital propagation stays TEME, interpolation stays inside the interval, and a ground track is display", () => {
  assert.equal(propagateElements().status, "refused")
  const elements = retainElements({
    id: "tle-branch",
    workspaceId: "ws-huron-south",
    epochEncoding: "16001.50000000",
    frame: "TEME",
    propagator: "SGP4",
    line1: "1 25544U 98067A   16001.50000000  .00016717  00000-0  10270-3 0  9005",
    line2: "2 25544  51.6435 185.2760 0006873  86.5390 273.6540 15.54838777  9010",
    retainedDigest: "sha256:abc",
  })
  const propagated = propagateTo(elements, "2016-01-01T12:00:00.000Z", 1)
  assert.equal("frame" in propagated && propagated.frame, "TEME")
  if (!("position" in propagated)) throw new Error("propagation did not return a state")
  assert.equal(propagated.covariance, "UNKNOWN")
  assert.equal(propagated.status, "propagated")
  assert.equal(propagated.admission, "UNADMITTED")
  const radius = Math.hypot(...propagated.position)
  assert.ok(radius > 6_700_000 && radius < 6_900_000)
  assert.equal(groundTrackDisplay(propagated).status, "refused")
  assert.equal(propagateTo(elements, "2016-01-10T12:00:00.000Z", 24).status, "refused")
  const covariance = { values: [1, 0, 0, 0, 1, 0, 0, 0, 1], preservedCorrelation: true as const }
  const left = retainState({
    id: "left",
    workspaceId: "ws-huron-south",
    origin: "geocenter",
    frame: "ITRF2020",
    convention: "GRS80",
    position: [6_378_137, 0, 0],
    velocity: [0, 0, 0],
    positionUnit: "metre",
    velocityUnit: "metre-per-second",
    epoch: "2016-06-01T00:00:00Z",
    timeScale: "UTC",
    covariance,
    status: "measured",
    model: null,
    validity: null,
    retainedDigest: "sha256:abc",
  })
  const right = retainState({
    ...left,
    id: "right",
    position: [6_378_137, 2, 0],
    epoch: "2016-06-01T02:00:00Z",
  })
  const mid = interpolateStates(left, right, "2016-06-01T01:00:00Z")
  assert.equal(mid.status, "interpolated")
  assert.equal(mid.position[1], 1)
  assert.throws(
    () => interpolateStates(left, right, "2016-06-01T03:00:00Z"),
    (error: unknown) => isFoundationError(error) && error.code === "interpolation",
  )
  const track = groundTrackDisplay(left)
  assert.equal(track.navigational, false)
  assert.equal(track.status, "display")
  if (track.status === "display") {
    assert.ok(Math.abs(track.longitude) < 1e-8)
    assert.ok(Math.abs(track.latitude) < 1e-8)
  }
})

test("declared lines, relationships, and publishers are retained and the bare paths stay refused", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "branch-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  assert.throws(
    () => fx.submitGeometry(LOCAL.tokens.ada, { kind: "LineString", coordinates: [] }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
  const line = fx.submitGeometry(LOCAL.tokens.ada, {
    kind: "LineString",
    coordinates: [[-82.4, 42.97], [-82.2, 43.01]],
    structure: "schematic",
    axisOrder: "lon,lat",
    uncertainty: "Schematic fixture line. Not a survey and not a Cesium path.",
  })
  assert.equal(line.kind, "LineString")
  assert.equal(fx.admit(LOCAL.tokens.ada, line.assertionId).decision, "admit")
  assert.throws(
    () => fx.submitRelationship(LOCAL.tokens.ada, "pending-review"),
    (error: unknown) => isFoundationError(error) && error.code === "adapter-pending",
  )
  const edge = fx.admitDeclaredRelationship(LOCAL.tokens.ada, {
    id: "edge-synth",
    type: "supplies",
    from: "fixture-a",
    to: "fixture-b",
    sources: ["fixture-source"],
    synthetic: true,
    policy: "policy.synthetic-demonstration",
    evidence: "The fixture states the supply. This is not a publisher record.",
  })
  assert.equal(edge.admitted, true)
  assert.equal(edge.releaseEligible, false)
  assert.equal(edge.canonicalId, null)
  assert.throws(
    () => fx.admitDeclaredRelationship(LOCAL.tokens.ncp, {
      id: "edge-ncp",
      type: "supplies",
      from: "fixture-a",
      to: "fixture-b",
      sources: ["fixture-source"],
      synthetic: true,
      policy: "policy.synthetic-demonstration",
      evidence: "NCP cannot admit.",
    }),
    (error: unknown) => isFoundationError(error) && error.code === "forbidden",
  )
  assert.throws(
    () => fx.submitPublisher(LOCAL.tokens.ada, { publisher: "example" }),
    (error: unknown) => isFoundationError(error) && error.code === "adapter-pending",
  )
  const publisher = fx.retainDeclaredPublisher(LOCAL.tokens.ada, {
    id: "publisher-synth",
    name: "Fixture publisher",
    statement: "Synthetic demonstration only.",
    synthetic: true,
    policy: "policy.synthetic-demonstration",
  })
  assert.equal(publisher.profileExecuted, false)
  assert.equal(publisher.releaseEligible, false)
  assert.equal(fx.fold().publishers.get("publisher-synth")?.admitted, true)
})

test("a held-out comparison can lose, and the sibling trees stay outside this workspace", () => {
  const loss = compareHeldOut({
    modelVersion: "fixture-model.v1",
    baselineVersion: "fixture-baseline.v0",
    training: [{ id: "t1", actual: 1, model: 1, baseline: 1 }],
    heldOut: [{ id: "h1", actual: 10, model: 0, baseline: 9 }],
  })
  assert.equal(loss.beatsBaseline, false)
  assert.throws(
    () => compareHeldOut({
      modelVersion: "fixture-model.v1",
      baselineVersion: "fixture-baseline.v0",
      training: [{ id: "same", actual: 1, model: 1, baseline: 1 }],
      heldOut: [{ id: "same", actual: 1, model: 1, baseline: 2 }],
    }),
    (error: unknown) => isFoundationError(error) && error.code === "model",
  )
  for (const name of [
    "Notations Kernel",
    "Notations-Ecosystem control-plane",
    "BIM-State-Transformer-Engine",
    "God's Eye View / Cesium",
  ]) {
    const probe = probeSibling(repoRoot, name)
    assert.equal(probe.integrated, false)
    assert.equal(probe.treePresent, false)
    assert.equal(probe.cesiumInstalled, false)
  }
  assert.throws(() => dispatchSibling("Cesium"), (error: unknown) => isFoundationError(error) && error.code === "not-integrated")
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { dependencies: Record<string, string> }
  assert.equal(pkg.dependencies.cesium, undefined)
  assert.equal(pkg.dependencies["satellite.js"], "5.0.0")
})

function candidate(suffix: string, recordKey: string, label: string) {
  return {
    id: `ident-${suffix}`,
    observationId: `obs-${suffix}`,
    contentDigest: `sha256:${suffix.repeat(64).slice(0, 64)}`,
    recordKey,
    label,
  }
}
