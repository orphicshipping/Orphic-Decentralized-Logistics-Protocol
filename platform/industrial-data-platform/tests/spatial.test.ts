import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { handleRequest } from "../src/foundation/http"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import {
  compareSites,
  deriveAnalytical,
  displayWebMercator,
  geoJsonPosition,
  localDisplacement,
  preserveNative,
} from "../src/platform/spatial"
import { planConversion, boundsAreNotWgs84, antimeridian } from "../src/platform/spatial-planner"
import { resolveFrame, spatialApplicability } from "../src/platform/spatial-registry"
import { foundation, repoRoot } from "./support"

const facility = () =>
  preserveNative({
    id: "site-csrs",
    workspaceId: "ws-huron-south",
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
    uncertainty: "network",
    uncertaintyBasis: "survey",
    acquiredAt: "2026-10-24T22:00:00.000Z",
    eventTime: "2010.0",
  })

test("native frames stay distinct and a missing model is not a silent shift", () => {
  assert.throws(
    () =>
      preserveNative({
        id: "bad",
        workspaceId: "ws",
        classification: "geographic",
        coordinates: [1, 2],
        identifier: "WGS 84",
        datum: "NAD83(CSRS)",
        realization: "NAD83(CSRS) v7",
        epoch: "2010.0",
        axisOrder: ["longitude", "latitude"],
        units: ["degree", "degree"],
      }),
    (error: unknown) => isFoundationError(error) && error.code === "datum-relabel",
  )
  assert.throws(
    () =>
      preserveNative({
        id: "bare-nad",
        workspaceId: "ws",
        classification: "geographic",
        coordinates: [1, 2],
        identifier: "NAD83",
        datum: "NAD83",
        axisOrder: ["longitude", "latitude"],
        units: ["degree", "degree"],
      }),
    (error: unknown) => isFoundationError(error) && error.code === "datum-unspecified",
  )
  assert.throws(
    () =>
      geoJsonPosition({
        id: "elev",
        workspaceId: "ws",
        longitude: -82.4,
        latitude: 42.97,
        ellipsoidalHeightMetres: 180,
        heightType: "CGVD2013",
      }),
    (error: unknown) => isFoundationError(error) && error.code === "height-not-ellipsoidal",
  )
  const gps = geoJsonPosition({
    id: "gps",
    workspaceId: "ws",
    longitude: -82.41,
    latitude: 42.98,
    ellipsoidalHeightMetres: 176.2,
    uncertainty: "receiver",
    acquiredAt: "2026-10-24T22:00:00.000Z",
  })
  assert.equal(gps.crs.datum, "WGS 84")
  assert.equal(gps.crs.identifier, "OGC:CRS84")
  assert.equal(gps.vertical.heightType, "ellipsoidal")
  assert.equal(gps.admission, "UNADMITTED")
  assert.equal(gps.wellFormed, true)
  assert.notEqual(gps.epoch, gps.acquiredAt)
  const plant = preserveNative({
    id: "mill",
    workspaceId: "ws",
    classification: "local",
    coordinates: [1200, 400],
    identifier: "plant-frame-a",
    datum: null,
    axisOrder: ["x", "y"],
    axisDirections: ["east", "north"],
    units: ["millimetre", "millimetre"],
    uncertainty: null,
  })
  assert.equal(compareSites(facility(), gps).distance, null)
  assert.equal(compareSites(plant, gps).status, "unavailable")
  const missing = deriveAnalytical(facility(), {
    id: "to-wgs",
    targetIdentifier: "OGC:CRS84",
    targetClass: "geographic",
    operation: null,
    gridHashes: [],
    outputEpoch: "2026.0",
  })
  assert.equal(missing.status, "unavailable")
  assert.equal(missing.output, null)
  assert.equal(missing.accuracyImproved, false)
  assert.deepEqual(facility().coordinates, [-82.4, 42.97])
  const display = displayWebMercator(facility())
  assert.equal(display.status, "unavailable")
  assert.equal(display.groundDistance, false)
  const shown = displayWebMercator(gps)
  assert.equal(shown.status, "derived")
  assert.equal(shown.groundDistance, false)
  assert.deepEqual(gps.coordinates.slice(0, 2), [-82.41, 42.98])
})

test("the ledger keeps the native observation when a conversion is recorded", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spatial-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  const native = facility()
  fx.retainSpatial(LOCAL.tokens.ada, native)
  const conversion = deriveAnalytical(native, {
    id: "conv-1",
    targetIdentifier: "OGC:CRS84",
    targetClass: "geographic",
    operation: "grid-unavailable",
    gridHashes: [],
  })
  const recorded = fx.recordSpatialConversion(LOCAL.tokens.ada, conversion)
  assert.deepEqual(recorded.nativeCoordinates, [-82.4, 42.97])
  assert.equal(fx.fold().spatialObservations.get("site-csrs")?.admission, "UNADMITTED")
  assert.equal(fx.fold().spatialConversions.get("conv-1")?.status, "unavailable")
  const heightLeft = fx.fold().spatialObservations.get("site-csrs")?.height as { presence?: string; value?: number | null }
  assert.equal(heightLeft?.presence, "ABSENT")
  assert.equal(heightLeft?.value, null)
  const restored = fx.restoreTo(LOCAL.tokens.ada, fs.mkdtempSync(path.join(os.tmpdir(), "spatial-restore-")))
  assert.equal(restored.fold().spatialObservations.get("site-csrs")?.epoch, "2010.0")
  assert.equal(restored.fold().spatialObservations.get("site-csrs")?.registryRevision, "registry.spatial.v1")
  const exported = await handleRequest(
    new Request("http://desk.local/api/spatial", { headers: { authorization: `Bearer ${LOCAL.tokens.ada}` } }),
    ["spatial"],
    { foundation: () => restored },
  )
  assert.equal(exported.status, 200)
  const body = (await exported.json()) as { observations: { epoch?: string; registryRevision?: string }[]; proj: boolean }
  assert.equal(body.proj, false)
  assert.equal(body.observations[0]?.epoch, "2010.0")
  assert.equal(body.observations[0]?.registryRevision, "registry.spatial.v1")
})

test("ordering, zero, missing CRS, area, and local frames stay explicit", () => {
  assert.equal(boundsAreNotWgs84(-82.4, 42.97).assumed, false)
  const utm = resolveFrame("UTM")
  const nad = resolveFrame("NAD83")
  const epsg = resolveFrame("EPSG:4326")
  const crs84 = resolveFrame("OGC:CRS84")
  assert.equal("refused" in utm && utm.refused, true)
  assert.equal("refused" in nad && nad.refused, true)
  assert.equal("axisOrder" in epsg ? epsg.axisOrder[0] : "", "latitude")
  assert.equal("axisOrder" in crs84 ? crs84.axisOrder[0] : "", "longitude")
  const origin = geoJsonPosition({ id: "origin", workspaceId: "ws", longitude: 0, latitude: 0, ellipsoidalHeightMetres: 0 })
  assert.equal(origin.height.presence, "PRESENT")
  assert.equal(origin.height.value, 0)
  const flat = geoJsonPosition({ id: "flat", workspaceId: "ws", longitude: 0, latitude: 0 })
  assert.equal(flat.height.presence, "ABSENT")
  assert.equal(flat.height.value, null)
  const shown = displayWebMercator(flat)
  assert.equal(shown.status, "derived")
  assert.ok(Math.abs((shown.output?.[0] ?? 1)) < 1e-6)
  assert.ok(Math.abs((shown.output?.[1] ?? 1)) < 1e-6)
  assert.equal(shown.groundDistance, false)
  const seam = antimeridian([179, -179])
  assert.equal(seam.crosses, true)
  assert.equal(seam.rewritten, false)
  assert.deepEqual(seam.values, [179, -179])
  const pacific = preserveNative({
    id: "pacific",
    workspaceId: "ws",
    classification: "geographic",
    coordinates: [170, 0],
    identifier: "NAD83(CSRS) v7",
    datum: "NAD83(CSRS)",
    realization: "NAD83(CSRS) v7",
    epoch: "2010.0",
    axisOrder: ["longitude", "latitude"],
    units: ["degree", "degree"],
  })
  const pacificPlan = planConversion(pacific, "OGC:CRS84")
  assert.equal(pacificPlan.status === "refused" ? pacificPlan.code : "", "out-of-area")
  const unregistered = preserveNative({
    id: "machine",
    workspaceId: "ws",
    classification: "local",
    coordinates: [10, 25],
    identifier: "plant-frame-a",
    datum: null,
    axisOrder: ["x", "y"],
    units: ["millimetre", "millimetre"],
  })
  const other = preserveNative({
    id: "machine-2",
    workspaceId: "ws",
    classification: "local",
    coordinates: [12, 25],
    identifier: "plant-frame-a",
    datum: null,
    axisOrder: ["x", "y"],
    units: ["millimetre", "millimetre"],
  })
  const local = localDisplacement(unregistered, other)
  assert.equal("dx" in local ? local.dx : null, 2)
  assert.equal("georeferenced" in local ? local.georeferenced : true, false)
  const localPlan = planConversion(unregistered, "OGC:CRS84")
  assert.equal(localPlan.status === "refused" ? localPlan.code : "", "local-unregistered")
  assert.equal(spatialApplicability("fmcsa-company-census"), "not-applicable")
  assert.equal(spatialApplicability("eia-weekly-diesel"), "not-applicable")
  assert.equal(spatialApplicability("wb-pink-sheet"), "not-applicable")
  assert.equal(spatialApplicability("cftc-cot"), "not-applicable")
  assert.equal(spatialApplicability("maritime-ais"), "blocked-no-capture")
  assert.equal(spatialApplicability("samsara-vehicle-gps"), "blocked-no-capture")
})
