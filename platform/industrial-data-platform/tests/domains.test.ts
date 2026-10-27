import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { sha256 } from "../src/foundation/canonical"
import { isFoundationError } from "../src/foundation/canonical"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { decodeNavigationFixture, navigationMayTransform } from "../src/platform/navigation"
import {
  iersTerrestrialToCelestial,
  inertialVelocityOfFixedGround,
  propagateElements,
  retainElements,
  retainState,
  transformState,
} from "../src/platform/orbital"
import { convertDefined, resolveGpsWeek, retainUtc } from "../src/platform/time-scale"
import { receipt } from "../src/platform/transformation-receipt"
import { foundation, repoRoot } from "./support"

test("pinned time coverage, rollover, and Galileo stay explicit", () => {
  const before = retainUtc("2016-12-31T23:59:59Z")
  const leap = retainUtc("2016-12-31T23:59:60Z", "0")
  const after = retainUtc("2017-01-01T00:00:00Z")
  const later = retainUtc("2026-10-25T18:00:00Z")
  const bound = retainUtc("2027-01-01T00:00:00Z")
  const beyond = retainUtc("2027-01-01T00:00:01Z")
  assert.equal(before.gpsMinusUtc, 17)
  assert.equal(leap.encoding, "2016-12-31T23:59:60Z")
  assert.equal(leap.gpsMinusUtc, 17)
  assert.equal(after.gpsMinusUtc, 18)
  assert.equal(later.coverage, "in-coverage")
  assert.equal(later.gpsMinusUtc, 18)
  assert.equal(bound.taiMinusUtc, 37)
  assert.equal(beyond.coverage, "out-of-coverage")
  assert.equal(retainUtc("2016-06-01T00:00:00Z", "0004").fraction, "0004")
  assert.equal(resolveGpsWeek(0, "1.5", null).coverage, "unresolved")
  const gps = resolveGpsWeek(1, "10.25", 1)
  assert.throws(() => convertDefined(gps, "GST"), (error: unknown) => isFoundationError(error) && error.code === "time-scale")
  assert.throws(() => convertDefined(before, "UT1"), (error: unknown) => isFoundationError(error) && error.code === "time-scale")
})

test("a retained GNSS fixture does not turn DOP into an error bound", () => {
  const time = retainUtc("2016-06-01T00:00:00Z")
  const bytes = Buffer.from(JSON.stringify({
    id: "rx-1",
    constellation: "GPS",
    signal: "L1 C/A",
    time,
    mode: "invalid",
    dop: "1.2",
    integrity: null,
    correctionAge: "40",
    stale: true,
    frame: "OGC:CRS84",
  }))
  const decoded = decodeNavigationFixture(bytes, "ws-huron-south")
  decoded.solution.retainedDigest = sha256(bytes)
  assert.equal(decoded.observation.kind, "observable")
  assert.equal(decoded.solution.kind, "solution")
  assert.equal(decoded.solution.positionErrorBound, null)
  assert.equal(decoded.solution.dop, "1.2")
  assert.match(navigationMayTransform(decoded.solution).reason, /invalid|stale|integrity/)
  assert.throws(
    () => decodeNavigationFixture(Buffer.from(JSON.stringify({
      id: "gal",
      constellation: "Galileo",
      signal: "E1",
      time,
      mode: "3d-fix",
      dop: "1.0",
      integrity: "ok",
      correctionAge: "1",
      stale: false,
      frame: "WGS 84",
    })), "ws-huron-south"),
    (error: unknown) => isFoundationError(error) && error.code === "navigation-frame",
  )
})

test("orbital labels and the rotating-frame velocity term stay distinct", () => {
  const elements = retainElements({
    id: "tle-1",
    workspaceId: "ws-huron-south",
    epochEncoding: "16001.50000000",
    frame: "TEME",
    propagator: "SGP4",
    line1: "1 25544U 98067A   16001.50000000  .00016717  00000-0  10270-3 0  9005",
    line2: "2 25544  51.6435 185.2760 0006873  86.5390 273.6540 15.54838777  9010",
    retainedDigest: "sha256:abc",
  })
  assert.equal(elements.frame, "TEME")
  assert.equal(propagateElements().status, "refused")
  assert.throws(
    () => retainElements({ ...elements, frame: "ICRF", propagator: "SGP4" }),
    (error: unknown) => isFoundationError(error) && error.code === "orbital-product",
  )
  assert.throws(
    () => retainState({
      id: "bad-frame",
      workspaceId: "ws-huron-south",
      origin: "geocenter",
      frame: "ECI",
      convention: "unspecified",
      position: [1, 0, 0],
      velocity: [0, 0, 0],
      positionUnit: "metre",
      velocityUnit: "metre-per-second",
      epoch: "2016-06-01T00:00:00Z",
      timeScale: "UTC",
      covariance: "UNKNOWN",
      status: "measured",
      model: null,
      validity: null,
      retainedDigest: "sha256:abc",
    }),
    (error: unknown) => isFoundationError(error) && error.code === "ambiguous-frame",
  )
  assert.throws(
    () => retainState({
      id: "zero-cov",
      workspaceId: "ws-huron-south",
      origin: "geocenter",
      frame: "ITRF",
      convention: "body-fixed",
      position: [1, 0, 0],
      velocity: [0, 0, 0],
      positionUnit: "metre",
      velocityUnit: "metre-per-second",
      epoch: "2016-06-01T00:00:00Z",
      timeScale: "UTC",
      covariance: 0,
      status: "measured",
      model: null,
      validity: null,
      retainedDigest: "sha256:abc",
    }),
    (error: unknown) => isFoundationError(error) && error.code === "covariance",
  )
  assert.equal(iersTerrestrialToCelestial({ polarMotion: null, ut1MinusUtc: null, bulletin: null }).status, "refused")
  const omega = 7.292115e-5
  const radius = 6_378_137
  const state = transformState({
    position: [radius, 0, 0],
    velocity: [0, 0, 0],
    rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    omega: [0, 0, omega],
    originDisplacement: null,
    originVelocity: null,
  })
  const expected = inertialVelocityOfFixedGround([radius, 0, 0], [0, 0, omega])
  assert.ok(Math.abs(state.velocity[1] - expected[1]) < 1e-6)
  assert.ok(Math.abs(expected[1] - omega * radius) < 1e-4)
  assert.throws(
    () => transformState({
      position: [radius, 0, 0],
      velocity: [0, 0, 0],
      rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      omega: null,
      originDisplacement: null,
      originVelocity: null,
    }),
    (error: unknown) => isFoundationError(error) && error.code === "state-transform",
  )
})

test("domain records stay unadmitted and do not cross a workspace", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "domain-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  const time = retainUtc("2016-06-01T00:00:00Z")
  const bytes = Buffer.from(JSON.stringify({
    id: "rx-2",
    constellation: "GPS",
    signal: "L1 C/A",
    time,
    mode: "3d-fix",
    dop: "1.1",
    integrity: "available",
    correctionAge: "2",
    stale: false,
    frame: "OGC:CRS84",
  }))
  const decoded = decodeNavigationFixture(bytes, LOCAL.workspace)
  decoded.solution.retainedDigest = sha256(bytes)
  decoded.observation.retainedDigest = sha256(bytes)
  fx.retainDomainRecord(LOCAL.tokens.ncp, "navigation", decoded.solution)
  const note = receipt({
    id: "rcpt-1",
    workspaceId: LOCAL.workspace,
    inputId: decoded.solution.id,
    outputId: null,
    chain: ["navigation.metadata-check.v1"],
    implementation: "gnss-adapter.v1",
    dependencyDigests: [],
    coverage: "fixture",
    errorAssumption: "DOP is not an error bound.",
    result: "refused",
    refusal: navigationMayTransform({ ...decoded.solution, integrity: { ...decoded.solution.integrity, indicator: null } }).reason,
  })
  fx.retainDomainRecord(LOCAL.tokens.ncp, "receipt", note)
  assert.equal(fx.fold().navigationRecords.get(decoded.solution.id)?.admission, "UNADMITTED")
  assert.equal(fx.fold().transformationReceipts.get("rcpt-1")?.identityEquivalence, false)
  assert.throws(
    () => fx.retainDomainRecord(LOCAL.tokens.cleo, "navigation", decoded.observation),
    (error: unknown) => isFoundationError(error) && error.code === "workspace-isolation",
  )
})
