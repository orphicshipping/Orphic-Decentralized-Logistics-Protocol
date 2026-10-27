import assert from "node:assert/strict"
import test from "node:test"
import { canonical, hashCanonical, sha256 } from "../src/foundation/canonical"
import { executeCarrierSafer, type CarrierSaferRequest } from "../src/logistics/carrier-safer"
import { carrierSaferRehearsalCases } from "../src/pilot/carrier-safer-rehearsal"

function fixture(): CarrierSaferRequest { const request = structuredClone(carrierSaferRehearsalCases()[0].payload as CarrierSaferRequest); request.partial = false; return request }
function run(request = fixture()) { return executeCarrierSafer("carrier.safer-extract", request) }
function changeRaw(change: (html: string) => string) { const request = fixture(); request.rawDocumentHtml = change(request.rawDocumentHtml); return request }

test("SAFER retained label profile extracts declared identity/counts/status without regulatory approval", () => {
  const request = fixture(), before = structuredClone(request), result = run(request)
  assert.equal(result.status, "EXTRACTED"); assert.equal(result.identity.binding, "MATCHED_DECLARATION")
  assert.equal(result.fields.usdot.value, "1234567"); assert.equal(result.fields.legalName.value, "SYNTHETIC TEST CARRIER")
  assert.equal(result.fields.powerUnits.value, 8); assert.equal(result.fields.drivers.value, 7)
  assert.equal(result.fields.operatingAuthorityStatus.value, "AUTHORIZED FOR PROPERTY")
  assert.equal(result.interpretation.carrierApproved, false); assert.equal(result.interpretation.operatingAuthorityVerified, false)
  assert.equal(result.measurementSupportEstablished, false); assert.equal(result.executionAuthorized, false)
  assert.equal(result.standing, "UNADMITTED"); assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.inputDigest, `sha256:${hashCanonical(request)}`)
  const { contentDigest, ...body } = result; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(result, run(request)); assert.deepEqual(request, before)
})

test("exact original CRLF and Unicode custody binds distinct character and UTF8 cell offsets", () => {
  const request = changeRaw((raw) => raw.replace("<table>", "<table>\r\n").replace("SYNTHETIC TEST CARRIER", "🛳️ CAFÉ &amp; CO")), result = run(request)
  assert.equal(result.fields.legalName.value, "🛳️ CAFÉ & CO")
  assert.equal(result.document.rawUtf8Digest, `sha256:${sha256(Buffer.from(request.rawDocumentHtml))}`)
  assert.equal(result.document.rawByteCount, Buffer.byteLength(request.rawDocumentHtml))
  const binding = result.fields.drivers.candidates[0].provenance, bytes = Buffer.from(request.rawDocumentHtml)
  assert.ok((binding.startUtf8Byte as number) > (binding.startCharacter as number))
  const rawCell = request.rawDocumentHtml.slice(binding.startCharacter as number, binding.endCharacter as number)
  assert.equal(rawCell, "<td>7</td>"); assert.equal(bytes.subarray(binding.startUtf8Byte as number, binding.endUtf8Byte as number).toString(), rawCell)
  assert.equal(binding.rawCellDigest, `sha256:${sha256(rawCell)}`)
})

test("inline markup does not manufacture whitespace or collapse names containing none", () => {
  assert.equal(run(changeRaw((raw) => raw.replace("SYNTHETIC TEST CARRIER", "NONE SUCH <b>TRUCK</b>ING"))).fields.legalName.value, "NONE SUCH TRUCKING")
  assert.equal(run(changeRaw((raw) => raw.replace("USDOT Number:", "<b>USDOT</b> Number:"))).fields.usdot.value, "1234567")
})

test("explicit zero counts remain zero while valid grouping is parsed and unknowns stay absent", () => {
  const result = run(changeRaw((raw) => raw.replace("<td>8</td>", "<td>0</td>").replace("<td>7</td>", "<td>1,234</td>")))
  assert.equal(result.fields.powerUnits.value, 0); assert.equal(result.fields.drivers.value, 1234)
  const unknown = run(changeRaw((raw) => raw.replace("<td>8</td>", "<td>N/A</td>")))
  assert.equal(unknown.fields.powerUnits.value, null); assert.equal(unknown.fields.powerUnits.status, "ABSENT")
  assert.equal(unknown.fields.powerUnits.candidates[0].absenceReason, "SOURCE_PLACEHOLDER"); assert.equal(unknown.status, "HELD")
})

test("invalid count literals never become zero or approximate integers", () => {
  for (const value of ["-1", "1.5", "1e3", "NaN", "Infinity", "01", "1,23", "9007199254740992"]) {
    const result = run(changeRaw((raw) => raw.replace("<td>8</td>", `<td>${value}</td>`)))
    assert.equal(result.fields.powerUnits.status, "INVALID", value); assert.equal(result.fields.powerUnits.value, null)
  }
})

test("duplicate USDOT identities and conflicting source cells remain unselected", () => {
  const result = run(changeRaw((raw) => raw.replace("</table>", "<tr><th>USDOT Number:</th><td>7654321</td><th>Power Units:</th><td>19</td></tr></table>")))
  assert.equal(result.fields.usdot.status, "CONFLICTING"); assert.equal(result.fields.usdot.value, null)
  assert.equal(result.identity.binding, "UNRESOLVED"); assert.equal(result.fields.powerUnits.status, "CONFLICTING")
  assert.equal(result.fields.usdot.candidates.length, 2); assert.equal(result.status, "HELD")
})

test("same repeated value retains each binding while conflicting absence cannot overwrite a value", () => {
  const same = run(changeRaw((raw) => raw.replace("</table>", "<tr><th>Power Units:</th><td>8</td></tr></table>")))
  assert.equal(same.fields.powerUnits.value, 8); assert.equal(same.fields.powerUnits.candidates.length, 2)
  const mixed = run(changeRaw((raw) => raw.replace("</table>", "<tr><th>Power Units:</th><td>--</td></tr></table>")))
  assert.equal(mixed.fields.powerUnits.status, "CONFLICTING"); assert.equal(mixed.fields.powerUnits.value, null)
})

test("declared expected identity mismatch and unknown identity are held rather than matched by name", () => {
  const mismatch = fixture(); mismatch.expectedUsdot = "7654321"; assert.equal(run(mismatch).identity.binding, "MISMATCH")
  const unknown = fixture(); unknown.expectedUsdot = null; assert.equal(run(unknown).identity.binding, "UNBOUND"); assert.equal(run(unknown).status, "HELD")
  for (const value of ["0", "0123", "1e3", "1234567890", " 123"]) { const bad = fixture(); bad.expectedUsdot = value; assert.throws(() => run(bad)) }
  for (const value of ["0", "0123", "123,456", "1234567890"]) assert.equal(run(changeRaw((raw) => raw.replace("<td>1234567</td>", `<td>${value}</td>`))).fields.usdot.status, "INVALID")
})

test("dated declarations distinguish a valid day, None reported and invalid calendar dates", () => {
  const result = run(changeRaw((raw) => raw.replace("</table>", "<tr><th>MCS-150 Form Date:</th><td>02/29/2024</td><th>Review Date:</th><td>02/29/2025</td></tr></table>")))
  assert.equal(result.fields.mcs150FormDate.value, "2024-02-29"); assert.equal(result.fields.safetyReviewDate.status, "INVALID")
  assert.equal(result.fields.outOfServiceDate.candidates[0].absenceReason, "NONE_REPORTED")
  assert.equal(result.interpretation.historicalStateEstablished, false)
})

test("inserted unrelated tables do not shift positional field extraction", () => {
  const result = run(changeRaw((raw) => raw.replace("<table>", "<table><tr><td>unrelated layout</td></tr></table><table>")))
  assert.equal(result.fields.usdot.value, "1234567"); assert.equal(result.fields.usdot.candidates[0].provenance.tableIndex, 1)
})

test("nested tables neither leak their text into parent labels nor borrow an outer row", () => {
  const nested = '<table><tr><td><table><tr><th>USDOT Number:</th><td>1234567</td></tr></table></td></tr></table>'
  const request = fixture(); request.rawDocumentHtml = nested; assert.equal(run(request).fields.usdot.value, "1234567")
  request.rawDocumentHtml = '<table><tr><td><table><th>USDOT Number:</th><td>1234567</td></table></td></tr></table>'
  assert.equal(run(request).fields.usdot.value, null)
})

test("script, style, template, comments, URL attributes and event handlers are inert", () => {
  const request = changeRaw((raw) => raw.replace("<body>", '<body><script>fetch("https://never-fetch.invalid");"<tr><th>USDOT Number:</th><td>999</td></tr>"</script><style>.x{content:"<table>"}</style><template><table><tr><th>USDOT Number:</th><td>998</td></tr></table></template><!--<table><tr><th>USDOT Number:</th><td>997</td></tr></table>--><img src="https://never-fetch.invalid/image" onerror="throw 1">'))
  const result = run(request); assert.equal(result.fields.usdot.value, "1234567"); assert.equal(result.fields.usdot.candidates.length, 1)
  assert.equal(result.document.tableCount, 1)
})

test("raw-text containers cannot manufacture table fields", () => {
  for (const tag of ["textarea", "title", "xmp", "iframe", "noembed", "noframes"]) {
    const request = changeRaw((raw) => raw.replace("<body>", `<body><${tag}><table><tr><th>USDOT Number:</th><td>999</td></tr></table></${tag}>`))
    assert.equal(run(request).fields.usdot.value, "1234567", tag)
  }
  const plain = fixture(); plain.rawDocumentHtml = '<plaintext><table><tr><th>USDOT Number:</th><td>999</td></tr></table>'
  assert.equal(run(plain).fields.usdot.value, null)
  const nested = fixture(); nested.rawDocumentHtml = '<template><template></template><table><tr><th>USDOT Number:</th><td>999</td></tr></table></template>'
  assert.throws(() => run(nested), /Nested inert/)
})

test("malformed spaced or extended HTML tags cannot release raw-text source as table evidence", () => {
  for (const ending of ["</ script>", "< /script>", "< / script>", "</script\u00a0>", "</script-extra>"]) {
    const request = changeRaw((raw) => `<script>literal${ending}` + raw)
    assert.throws(() => run(request), /raw-text|markup/, ending)
  }
  for (const opening of ["< table>", "<table!>", "<tableé>"]) {
    const request = changeRaw((raw) => raw.replace("<table>", opening))
    assert.throws(() => run(request), /markup/, opening)
  }
  const allowed = changeRaw((raw) => '<script>literal</script \t> ' + raw)
  assert.equal(run(allowed).fields.usdot.value, "1234567")
})

test("inert template end tags inside scripts or comments cannot expose source table text", () => {
  for (const prefix of ['<template><script>const x="</template>";', '<template><!-- hidden </template>']) {
    const request = changeRaw((raw) => prefix + raw)
    assert.throws(() => run(request), /raw-text|comment/)
  }
  for (const prefix of ['<template><script>const x="</template>";</script></template>', '<template><!-- hidden </template> --></template>']) {
    const request = changeRaw((raw) => prefix + raw)
    assert.equal(run(request).fields.usdot.value, "1234567")
  }
})

test("HTML script escape states outside the inert profile are refused", () => {
  for (const prefix of ['<script><!--<script></script>', '<template><script><!--<script></script>']) {
    const request = changeRaw((raw) => prefix + raw)
    assert.throws(() => run(request), /escape\/comment/)
  }
})

test("optional table-cell/row closing recovers exact supplied label cells", () => {
  const request = fixture(); request.rawDocumentHtml = '<table><tr><th>USDOT Number:<td>1234567<tr><th>Drivers:<td>7</table>'
  const result = run(request); assert.equal(result.fields.usdot.value, "1234567"); assert.equal(result.fields.drivers.value, 7)
  const p = result.fields.usdot.candidates[0].provenance
  assert.equal(request.rawDocumentHtml.slice(p.startCharacter as number, p.endCharacter as number), "<td>1234567")
})

test("unknown statuses/labels and missing value cells remain explicit", () => {
  const result = run(changeRaw((raw) => raw.replace("ACTIVE", "MAYBE ACTIVE").replace("<th>Drivers:</th><td>7</td>", "<th>Drivers:</th>").replace("</table>", "<tr><th>Unrecognized Field:</th><td>declared</td></tr></table>")))
  assert.ok(result.reasons.includes("USDOT_STATUS_UNRECOGNIZED")); assert.equal(result.fields.drivers.candidates[0].absenceReason, "VALUE_CELL_ABSENT")
  assert.equal(result.coverage.unrecognizedLabels[0].label, "Unrecognized Field:")
  assert.equal(result.interpretation.carrierApproved, false)
})

test("a no-match page is held, not an empty approved carrier", () => {
  const request = fixture(); request.rawDocumentHtml = "<html><body>Sorry, no records matching this request</body></html>"
  const result = run(request); assert.equal(result.status, "HELD"); assert.ok(result.reasons.includes("SOURCE_REPORTS_NO_MATCH"))
  assert.ok(result.reasons.includes("NO_SUPPORTED_TABLE_ROWS")); assert.equal(result.fields.usdot.value, null)
})

test("source partiality/conflicts/retrieval absence retain complete exact lineage", () => {
  const request = fixture(); request.partial = true; request.retrievedAt = null; request.conflictsWith = ["obs-pilot-safer-conflict"]; request.inputObservationIds = ["obs-pilot-safer-conflict", "obs-pilot-safer-html"]
  const result = run(request); assert.deepEqual(result.sourceObservationIds, request.inputObservationIds)
  assert.ok(result.reasons.includes("SOURCE_DOCUMENT_DECLARED_PARTIAL")); assert.ok(result.reasons.includes("SOURCE_DOCUMENT_DECLARED_CONFLICTS")); assert.ok(result.reasons.includes("RETRIEVAL_TIME_UNKNOWN"))
  request.inputObservationIds = ["obs-pilot-safer-html"]; assert.throws(() => run(request), /lineage/)
})

test("unsupported/malformed/entity and oversized HTML is refused without truncation", () => {
  for (const raw of ['<table><tr><td x="unterminated>', "<table><!--never closed", "<script>never closed", "<table><tr><th>&unknown;</th></tr></table>", "<p>&#0;</p>", "<p>&#xD800;</p>", "<p>&#x110000;</p>", "<p>\u0000</p>", "x".repeat(40 * 1024 + 1)]) { const request = fixture(); request.rawDocumentHtml = raw; assert.throws(() => run(request), raw.slice(0, 60)) }
  const request = fixture(); request.rawDocumentHtml = '<div>'.repeat(33) + 'x' + '</div>'.repeat(33); assert.throws(() => run(request), /depth/)
})

test("bad shapes, prototype tricks, nonfinite metadata and authority/tenant injections are refused", () => {
  const bad: unknown[] = [null, [], { ...fixture(), executionAuthorized: true }, { ...fixture(), extra: { tenantId: "other" } }, { ...fixture(), partial: NaN }, { ...fixture(), expectedUsdot: 123 }, { ...fixture(), retrievedAt: "2026-02-30T00:00:00.000Z" }]
  const sparse = fixture(); sparse.sourceObservationIds = Array(2); bad.push(sparse)
  const custom = fixture(); Object.setPrototypeOf(custom.inputObservationIds, null); bad.push(custom)
  const accessor = fixture(); Object.defineProperty(accessor, "operationId", { get() { throw new Error("accessor executed") }, enumerable: true }); bad.push(accessor)
  const cyclic = fixture() as unknown as Record<string, unknown>; cyclic.extra = cyclic; bad.push(cyclic)
  for (const payload of bad) assert.throws(() => executeCarrierSafer("carrier.safer-extract", payload))
  assert.throws(() => executeCarrierSafer("carrier.unknown", fixture()))
  assert.equal(canonical(run()), canonical(run()))
})
