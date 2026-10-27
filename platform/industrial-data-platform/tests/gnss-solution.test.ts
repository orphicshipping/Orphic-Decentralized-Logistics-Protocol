import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessGnssSolution, type GnssSolutionRequest } from "../src/scientific/gnss-solution"

const llhHeader = "% (lat/lon/height=WGS84/ellipsoidal,Q=1:fix,2:float,3:sbas,4:dgps,5:single,6:ppp,ns=# of satellites)\n%  GPST latitude(deg) longitude(deg) height(m) Q ns sdn(m) sde(m) sdu(m) sdne(m) sdeu(m) sdun(m) age(s) ratio"
const good = "2026/10/27 12:00:00.000 45 9 100 1 10 2 3 4 -1 0.5 0 0.1 4"
function fixture(...lines: string[]): GnssSolutionRequest {
  return {
    contract: "sensing.gnss-solution.request.v1", tenantId: "pilot-huron-south", assessmentId: "pilot-gnss-quality",
    inputObservationIds: ["obs-pilot-gnss-export"],
    documents: [{ id: "pilot-rtklib-export", coordinateFormat: "llh-degrees", timeScale: "GPST", heightReference: "ellipsoidal", text: `${llhHeader}\n${(lines.length ? lines : [good]).join("\n")}\n`, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-gnss-export"] }],
    policy: { allowedQualities: [1], minimumSatellites: 8, maximumCorrectionAgeSeconds: 1, minimumRatio: 3, maximumAxisStdM: 5 },
  }
}

test("RTKLIB LLH export preserves GPST and reconstructs signed-root covariance in ENU order", () => {
  const request = fixture(), copy = structuredClone(request)
  const result = assessGnssSolution(request)
  const row = result.rows[0]!
  assert.equal(row.status, "MEETS_DECLARED_POLICY")
  assert.deepEqual(row.time, { calendar: "2026-10-27T12:00:00.000000000", scale: "GPST", utcInstant: null })
  assert.deepEqual(row.position, { format: "llh-degrees", values: [45, 9, 100], heightReference: "ellipsoidal" })
  assert.deepEqual(row.covariance.usableMatrixM2, [[9, -1, 0.25], [-1, 4, 0], [0.25, 0, 16]])
  assert.equal(row.covariance.axisOrder, "ENU")
  assert.equal(row.quality.correctionAgeSeconds, 0.1)
  assert.equal(row.quality.label, "fixed")
  assert.equal(result.coverage.continuousTrackingEstablished, false)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.authoritative, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.measurementSupportEstablished, false)
  assert.deepEqual(request, copy)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(request)}`)
  assert.equal(result.documents[0]!.sourceTextDigest, `sha256:${createHash("sha256").update(request.documents[0]!.text, "utf8").digest("hex")}`)
})

test("missing position/covariance fields stay absent and float does not become a fixed or safe solution", () => {
  const result = assessGnssSolution(fixture(good, "2026/10/27 12:00:01.000 45 9 - 2 7 - 3 4 -1 0.5 0 2 2"))
  const row = result.rows[1]!
  assert.equal(row.status, "HELD")
  assert.equal(row.quality.label, "float")
  assert.deepEqual(row.position!.values, [45, 9, null])
  assert.equal(row.covariance.reportedSignedRootsM[0], null)
  assert.equal(row.covariance.usableMatrixM2, null)
  assert.ok(row.reasons.includes("position-component-unobserved"))
  assert.ok(row.reasons.includes("solution-quality-not-allowed"))
  assert.ok(row.reasons.includes("correction-age-exceeded-or-unobserved"))
  assert.ok(row.reasons.includes("ambiguity-ratio-insufficient-or-unobserved"))
  assert.equal(result.coverage.meetsPolicyCount, 1)
  assert.equal(result.coverage.heldCount, 1)
  assert.equal(result.coverage.isPartial, true)
})

test("orthometric height is retained separately and UTC is labelled without a GPST conversion", () => {
  const request = fixture()
  const doc = request.documents[0]!
  doc.timeScale = "UTC"; doc.heightReference = "orthometric"
  doc.text = doc.text.replace("WGS84/ellipsoidal", "WGS84/geodetic").replace("GPST", "UTC")
  const row = assessGnssSolution(request).rows[0]!
  assert.equal(row.position!.heightReference, "orthometric")
  assert.equal(row.position!.values[2], 100)
  assert.deepEqual(row.time, { calendar: "2026-10-27T12:00:00.000000000", scale: "UTC", utcInstant: "2026-10-27T12:00:00.000000000Z" })
  doc.text = doc.text.replace("12:00:00.000", "12:00:00.123456789")
  assert.equal(assessGnssSolution(request).rows[0]!.time!.utcInstant, "2026-10-27T12:00:00.123456789Z")
})

test("ECEF output keeps XYZ covariance order instead of pretending its Z axis is local vertical", () => {
  const request = fixture()
  request.documents[0] = {
    ...request.documents[0]!, coordinateFormat: "ecef-m", heightReference: "not-applicable",
    text: "% (x/y/z-ecef=WGS84,Q=1:fix,2:float)\n% GPST x-ecef(m) y-ecef(m) z-ecef(m) Q ns sdx(m) sdy(m) sdz(m) sdxy(m) sdyz(m) sdzx(m) age(s) ratio\n2026/10/27 12:00:00 6378137 0 0 1 10 2 3 4 -1 0.5 1.5 0.1 4\n",
  }
  const row = assessGnssSolution(request).rows[0]!
  assert.equal(row.status, "MEETS_DECLARED_POLICY")
  assert.equal(row.covariance.axisOrder, "XYZ")
  assert.deepEqual(row.covariance.usableMatrixM2, [[4, -1, 2.25], [-1, 9, 0.25], [2.25, 0.25, 16]])
  assert.deepEqual(row.position!.values, [6_378_137, 0, 0])
})

test("measured zeros remain zero, required unknown quality metrics hold, and exact policy boundaries pass", () => {
  const request = fixture("2026/10/27 12:00:00 0 0 0 1 8 5 5 5 0 0 0 1 3")
  let row = assessGnssSolution(request).rows[0]!
  assert.equal(row.status, "MEETS_DECLARED_POLICY")
  assert.deepEqual(row.position!.values, [0, 0, 0])
  assert.deepEqual(row.covariance.usableMatrixM2, [[25, 0, 0], [0, 25, 0], [0, 0, 25]])
  request.documents[0]!.text = request.documents[0]!.text.replace("0 0 0 1 8", "0 0 0 - -")
  row = assessGnssSolution(request).rows[0]!
  assert.equal(row.quality.code, null)
  assert.equal(row.quality.satellites, null)
  assert.equal(row.status, "HELD")
})

test("invalid reported covariance is retained diagnostically and cannot be usable", () => {
  const request = fixture("2026/10/27 12:00:00 45 9 100 1 10 1 1 1 2 0 0 0.1 4")
  let row = assessGnssSolution(request).rows[0]!
  assert.equal(row.covariance.status, "INVALID")
  assert.deepEqual(row.covariance.reportedMatrixM2, [[1, 4, 0], [4, 1, 0], [0, 0, 1]])
  assert.equal(row.covariance.usableMatrixM2, null)
  assert.equal(row.status, "HELD")
  // A determinant/minor tolerance can incorrectly accept this matrix: eigenvalues include -1e-6.
  request.documents[0]!.text = `${llhHeader}\n2026/10/27 12:00:00 45 9 100 1 10 1 0 0 0 0.001 0 0.1 4\n`
  row = assessGnssSolution(request).rows[0]!
  assert.equal(row.covariance.status, "INVALID")
  assert.equal(row.covariance.usableMatrixM2, null)
})

test("PSD validation is relative to the actual covariance scale, including tiny indefinite correlations", () => {
  for (const std of [1, 1e-6, 1e-12, 1e-100]) {
    const cross = std * Math.sqrt(10)
    const request = fixture(`2026/10/27 12:00:00 45 9 100 1 10 ${std} ${std} ${std} ${cross} 0 0 0.1 4`)
    const row = assessGnssSolution(request).rows[0]!
    assert.equal(row.covariance.status, "INVALID", `Indefinite relative correlation at sd=${std} must be held.`)
    assert.equal(row.covariance.usableMatrixM2, null)
    assert.equal(row.status, "HELD")
    assert.ok(row.covariance.reportedMatrixM2 !== null)
    assert.ok(row.covariance.toleranceM2 < std * std * 1e-10)
    request.documents[0]!.text = `${llhHeader}\n2026/10/27 12:00:00 45 9 100 1 10 ${std} ${std} ${std} 0 0 0 0.1 4\n`
    assert.equal(assessGnssSolution(request).rows[0]!.covariance.status, "PSD_WITHIN_TOLERANCE")
  }
  const underflow = assessGnssSolution(fixture("2026/10/27 12:00:00 45 9 100 1 10 1e-200 1 1 0 0 0 0.1 4"))
  assert.equal(underflow.rows[0]!.status, "MALFORMED")
  assert.ok(underflow.rows[0]!.reasons.includes("malformed-row:covariance-square-underflow"))
})

test("textual nonzero underflow is malformed instead of manufacturing zero while genuine exponent zero remains zero", () => {
  const fields = good.split(" ")
  for (const index of [2, 4, 7, 10, 13, 14]) {
    for (const token of ["1e-1000", "-1e-1000", "0.000000000000000001e-1000"]) {
      const changed = [...fields]; changed[index] = token
      const row = assessGnssSolution(fixture(changed.join(" "))).rows[0]!
      assert.equal(row.status, "MALFORMED", `Nonzero underflow token ${token} at field ${index}`)
      assert.ok(row.reasons.includes("malformed-row:numeric-underflow"))
      assert.equal(row.covariance.usableMatrixM2, null)
    }
  }
  for (const token of ["0e-1000", "-0.000", "+0.000e-1000"]) {
    const changed = [...fields]; changed[4] = token
    const row = assessGnssSolution(fixture(changed.join(" "))).rows[0]!
    assert.equal(row.status, "MEETS_DECLARED_POLICY")
    assert.equal(row.position!.values[2], 0)
  }
})

test("malformed row clocks, tokens and numeric fields are explicit diagnostics rather than atof zeroes", () => {
  const broken = [
    good.replace("12:00:00.000", "23:59:60.000"), good.replace("2026/10/27", "2026/02/30"),
    good.replace("45 9 100", "NaN 9 100"), good.replace("45 9 100", "91 9 100"),
    good.replace("1 10 2 3 4", "8 10 2 3 4"), good.replace("1 10 2 3 4", "1 10 -2 3 4"),
    good + " extra", "2442 216000 45 9 100 1 10 2 3 4 -1 0.5 0 0.1 4",
  ]
  const result = assessGnssSolution(fixture(...broken))
  assert.equal(result.rows.length, broken.length)
  assert.ok(result.rows.every((row) => row.status === "MALFORMED" && row.partial))
  assert.equal(result.coverage.malformedCount, broken.length)
  assert.equal(result.coverage.meetsPolicyCount, 0)
})

test("same-time versions and arrival regressions remain linked instead of overwrite", () => {
  const result = assessGnssSolution(fixture(good, good, good.replace("45 9 100", "45 9 101"), good.replace("12:00:00.000", "11:59:59.000")))
  assert.equal(result.rows.length, 4)
  assert.equal(result.rows[1]!.duplicateOfRowId, result.rows[0]!.id)
  assert.ok(result.rows.slice(0, 3).every((row) => row.reasons.includes("same-time-solution-conflict") && row.status === "HELD"))
  assert.ok(result.rows[3]!.reasons.includes("solution-time-arrival-regression"))
  assert.equal(result.rows[3]!.status, "HELD")
})

test("partial sources and unresolved conflicts hold otherwise complete policy-compliant rows", () => {
  const request = fixture()
  request.documents[0]!.partial = true; request.documents[0]!.conflictsWith = ["obs-pilot-conflict"]
  request.inputObservationIds.push("obs-pilot-conflict")
  const result = assessGnssSolution(request)
  assert.equal(result.rows[0]!.status, "HELD")
  assert.ok(result.rows[0]!.reasons.includes("partial-source-support"))
  assert.ok(result.rows[0]!.reasons.includes("unresolved-source-conflict"))
  assert.deepEqual(result.sourceObservationIds, ["obs-pilot-conflict", "obs-pilot-gnss-export"])
  assert.deepEqual(result.rows[0]!.sourceObservationIds, result.sourceObservationIds)
})

test("unsupported or mismatched headers, height conventions, separators and duplicate header authority are refused", () => {
  const mutations: ((value: GnssSolutionRequest) => void)[] = [
    (r) => { r.documents[0]!.timeScale = "UTC" },
    (r) => { r.documents[0]!.heightReference = "orthometric" },
    (r) => { r.documents[0]!.text = r.documents[0]!.text.replace("WGS84", "Tokyo") },
    (r) => { r.documents[0]!.text = r.documents[0]!.text.replace("lat/lon/height=WGS84/ellipsoidal,", "lat/lon/height=Tokyo/ellipsoidal,note=lat/lon/height=WGS84/ellipsoidal,") },
    (r) => { r.documents[0]!.text = r.documents[0]!.text.replace("lat/lon/height=WGS84/ellipsoidal,", "note=lat/lon/height=WGS84/ellipsoidal,") },
    (r) => { r.documents[0]!.text = r.documents[0]!.text.replace("lat/lon/height=WGS84/ellipsoidal,", "lat/lon/height=WGS84/ellipsoidal,lat/lon/height=WGS84/ellipsoidal,") },
    (r) => { r.documents[0]!.text = r.documents[0]!.text.replace("lat/lon/height=WGS84/ellipsoidal,", "lat/lon/height=WGS84/ellipsoidal,x/y/z-ecef=WGS84,") },
    (r) => { r.documents[0]!.text += `${llhHeader}\n` },
    (r) => { r.documents[0]!.text = r.documents[0]!.text.replace("latitude(deg)", "latitude(d'\")") },
    (r) => { r.documents[0]!.text = r.documents[0]!.text.replace(/ /g, ",") },
    (r) => { r.documents[0]!.text = good },
  ]
  for (const mutate of mutations) { const r = fixture(); mutate(r); assert.throws(() => assessGnssSolution(r), /header|convention/) }
})

test("strict structural, tenant, lineage, policy and output bounds reject ambiguous input", () => {
  const mutations: ((value: GnssSolutionRequest) => void)[] = [
    (r) => { Object.assign(r, { tenantId: null }) }, (r) => { Object.assign(r, { authoritative: true }) },
    (r) => { r.inputObservationIds = ["unbound"] }, (r) => { r.documents[0]!.conflictsWith = ["unbound"] },
    (r) => { r.policy.allowedQualities = [1, 1] }, (r) => { r.policy.allowedQualities = [0] },
    (r) => { r.policy.maximumAxisStdM = -1 }, (r) => { r.documents[0]!.text += "x".repeat(1025) },
    (r) => { r.documents[0]!.text = `${llhHeader}\n${(good + "\n").repeat(129)}` },
  ]
  for (const mutate of mutations) { const r = fixture(); mutate(r); assert.throws(() => assessGnssSolution(r)) }
})

test("JSON accessors, cycles and sparse arrays are refused before evaluation", () => {
  let called = 0
  const getter = fixture(); Object.defineProperty(getter, "tenantId", { enumerable: true, get() { called++; return "pilot-huron-south" } })
  assert.throws(() => assessGnssSolution(getter), /Accessors/); assert.equal(called, 0)
  const sparse = fixture(); sparse.documents = new Array(1)
  assert.throws(() => assessGnssSolution(sparse), /dense/)
  const extended = fixture(); Object.defineProperty(extended.documents, "hidden", { value: "unbound" })
  assert.throws(() => assessGnssSolution(extended), /dense/)
  const cyclic = fixture(); Object.assign(cyclic.policy, { recursive: cyclic })
  assert.throws(() => assessGnssSolution(cyclic), /acyclic/)
})
