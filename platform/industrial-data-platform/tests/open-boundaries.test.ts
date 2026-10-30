import assert from "node:assert/strict"
import test from "node:test"
import { inspectPinnedArrowFile } from "../src/capabilities/arrow-bytes"
import { sha256 } from "../src/foundation/canonical"
import { assessExternalEvidence } from "../src/industrial/external-evidence"
import { industrialReport } from "../src/industrial/report"
import { assessPresentationInterchange } from "../src/products/presentation-interchange"
import { assessSpatialBytes } from "../src/platform/spatial-bytes"
import { repoRoot } from "./support"

const digest = "a".repeat(64)
const tiff = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00])

test("a declared COG header is reviewable and a truncated, compressed, or unbound orthometric claim is held", () => {
  const reviewable = assessSpatialBytes({ format: "COG", bytes: tiff, declaredByteLength: tiff.length, crs: "EPSG:4326", heightReference: "ELLIPSOIDAL", axisOrder: "EAST_NORTH", epoch: "2026-10-29", compressed: false, partial: false, gridFile: null, companionGrids: [] })
  assert.equal(reviewable.status, "REVIEWABLE_BYTE_CONTRACT")
  assert.equal(reviewable.contentDigest, sha256(tiff))
  assert.equal(reviewable.bytesRetained, false)
  assert.equal(reviewable.geodeticQualificationEstablished, false)
  assert.equal(reviewable.decompressionExecuted, false)

  const truncated = assessSpatialBytes({ format: "COG", bytes: tiff.subarray(0, 4), declaredByteLength: 4, crs: "EPSG:4326", heightReference: "ELLIPSOIDAL", axisOrder: "EAST_NORTH", epoch: "2026-10-29", compressed: false, partial: true, gridFile: null, companionGrids: [] })
  assert.ok(truncated.holds.includes("TRUNCATED"))
  const compressed = assessSpatialBytes({ format: "LAS", bytes: Buffer.from("LASF"), declaredByteLength: 4, crs: "EPSG:4326", heightReference: "ELLIPSOIDAL", axisOrder: "NORTH_EAST", epoch: "2026-10-29", compressed: true, partial: false, gridFile: null, companionGrids: [] })
  assert.ok(compressed.holds.includes("COMPRESSION_NOT_EXECUTED"))
  const unbound = assessSpatialBytes({ format: "LAS", bytes: Buffer.from("LASF"), declaredByteLength: 4, crs: "EPSG:4326", heightReference: "ORTHOMETRIC", axisOrder: "EAST_NORTH", epoch: "2026-10-29", compressed: false, partial: false, gridFile: null, companionGrids: [] })
  assert.ok(unbound.holds.includes("HEIGHT_GEOID_UNBOUND"))
  const bad = assessSpatialBytes({ format: "LAS", bytes: Buffer.from("XXXX"), declaredByteLength: 4, crs: "EPSG:4326", heightReference: "ELLIPSOIDAL", axisOrder: "EAST_NORTH", epoch: "2026-10-29", compressed: false, partial: false, gridFile: null, companionGrids: [] })
  assert.ok(bad.holds.includes("MAGIC_MISMATCH"))
})

test("an IFC header stays frameless and a v6 geoid is not chained to the v7 velocity grid", () => {
  const ifc = Buffer.from("ISO-10303-21;HEADER;")
  const step = assessSpatialBytes({ format: "IFC", bytes: ifc, declaredByteLength: ifc.length, crs: "DECLARED_NONE", heightReference: "NONE", axisOrder: "NONE", epoch: null, compressed: false, partial: false, gridFile: null, companionGrids: [] })
  assert.equal(step.status, "REVIEWABLE_BYTE_CONTRACT")
  assert.equal(step.gridTransformationExecuted, false)

  const chained = assessSpatialBytes({ format: "GEOID", bytes: tiff, declaredByteLength: tiff.length, crs: "NAD83-CSRS", heightReference: "ORTHOMETRIC", axisOrder: "EAST_NORTH", epoch: "2010-01-01", compressed: false, partial: false, gridFile: "ca_nrc_CGG2013an83.tif", companionGrids: ["ca_nrc_NAD83v70VG.tif"] })
  assert.ok(chained.holds.includes("GEOID_VELOCITY_CHAIN_REFUSED"))
  assert.equal(chained.gridTransformationExecuted, false)
  assert.throws(() => assessSpatialBytes({ format: "COG", bytes: tiff, declaredByteLength: tiff.length + 1, crs: "EPSG:4326", heightReference: "ELLIPSOIDAL", axisOrder: "EAST_NORTH", epoch: "2026-10-29", compressed: false, partial: false, gridFile: null, companionGrids: [] }), /declared length/)
})

test("the pinned Arrow schema is copied and neither a warm worker nor jlrs is adopted", () => {
  const body = Buffer.concat([Buffer.from("ARROW1"), Buffer.from("orphic-f64-one"), Buffer.alloc(8), Buffer.from("ARROW1")])
  body.writeDoubleLE(1.5, 6 + "orphic-f64-one".length)
  const inspected = inspectPinnedArrowFile({ bytes: body, mediaType: "application/vnd.apache.arrow.file", byteLength: body.length, contentDigest: `sha256:${sha256(body)}`, requestWarmWorker: true, requestJlrs: true })
  assert.deepEqual(inspected.values, [1.5])
  assert.equal(inspected.valuesAreCopy, true)
  assert.equal(inspected.sourceBytesRetained, false)
  assert.equal(inspected.apacheArrowIpcFullyDecoded, false)
  assert.equal(inspected.warmWorkerAdopted, false)
  assert.equal(inspected.jlrsAdopted, false)
  assert.equal(inspected.runtimeDecoderAdopted, false)
  assert.equal(inspected.catalogInterchangeChanged, false)
  assert.equal(inspected.reason, "ADOPTION_REFUSED_PINNED_COPY_ONLY")

  const foreign = Buffer.concat([Buffer.from("ARROW1"), Buffer.from("other-schema-v1"), Buffer.alloc(8), Buffer.from("ARROW1")])
  const refused = inspectPinnedArrowFile({ bytes: foreign, mediaType: "application/vnd.apache.arrow.file", byteLength: foreign.length, contentDigest: `sha256:${sha256(foreign)}`, requestWarmWorker: false, requestJlrs: false })
  assert.equal(refused.decoded, false)
  assert.equal(refused.reason, "UNSUPPORTED_ARROW_SCHEMA")
  assert.throws(() => inspectPinnedArrowFile({ bytes: body, mediaType: "application/vnd.apache.arrow.file", byteLength: body.length, contentDigest: `sha256:${"b".repeat(64)}`, requestWarmWorker: false, requestJlrs: false }), /content digest/)
})

test("a view package keeps producer, recipient, revision and correction, and does not render", () => {
  const view = assessPresentationInterchange({ tenantId: "tenant-a", recipientId: "reviewer-a", purpose: "operations-review", producerId: "panel", schemaId: "view-v1", schemaDigest: digest, frame: "plant-local", units: "kg", time: "2026-10-29T12:00:00.000Z", artifactDigest: digest, revision: 2, supersedes: 1, correction: { correctsRevision: 1, reason: "late-sample" }, requestMakie: true, requestJetls: true })
  assert.equal(view.status, "REVIEWABLE_VIEW_PACKAGE")
  assert.equal(view.makieRendered, false)
  assert.equal(view.jetlsDiagnostics, false)
  assert.equal(view.untrustedCodeExecuted, false)
  assert.equal(view.renderReason, "PINNED_MAKIE_JETLS_ENVIRONMENT_ABSENT")
  assert.equal(view.admission, "UNADMITTED")
  assert.throws(() => assessPresentationInterchange({ ...view, producerId: view.recipientId, schemaDigest: digest, artifactDigest: digest, correction: null, requestMakie: false, requestJetls: false, status: undefined } as never), /different roles|exact identity/)
})

test("fixture and declared external claims stay unresolved, including on the industrial report", () => {
  const assessed = assessExternalEvidence({
    tenantId: "local-development",
    claims: [
      { kind: "HOSTED_CONTROLS", evidence: "FIXTURE", reference: null },
      { kind: "COMMERCIAL_RIGHTS", evidence: "DECLARED_EXTERNAL", reference: "customer-authority" },
      { kind: "FIELD_OR_HARDWARE", evidence: "ABSENT", reference: null },
    ],
  })
  assert.equal(assessed.closedFromFixtures, false)
  assert.equal(assessed.productionAuthentication, false)
  assert.equal(assessed.implemented, false)
  assert.equal(assessed.physicalActionAuthorized, false)
  assert.equal(assessed.admission, "UNADMITTED")
  assert.deepEqual(assessed.claims.map(claim => claim.status), ["UNRESOLVED", "UNRESOLVED", "UNRESOLVED", "UNRESOLVED"])
  assert.equal(assessed.claims[1]!.reason, "EXTERNAL_AUTHORITY_NOT_VERIFIED_HERE")
  assert.equal(assessed.claims[3]!.reason, "CLAIM_ABSENT")
  assert.throws(() => assessExternalEvidence({ tenantId: "local-development", claims: [{ kind: "HOSTED_CONTROLS", evidence: "PASS" as "FIXTURE", reference: null }] }), /declared kinds/)

  const report = industrialReport(repoRoot)
  assert.equal(report.production, "NO-GO")
  assert.equal(report.externalEvidence.physicalActionAuthorized, false)
  assert.equal(report.openBoundaries.warmWorkerAdopted, false)
  assert.equal(report.openBoundaries.jlrsAdopted, false)
  assert.equal(report.openBoundaries.makieRendered, false)
  assert.equal(report.openBoundaries.productionAuthentication, false)
})
