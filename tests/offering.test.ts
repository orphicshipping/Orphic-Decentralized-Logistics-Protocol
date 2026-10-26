import assert from "node:assert/strict"
import test from "node:test"

import { dataStamp } from "../src/platform/data-stamp"
import {
  CASE_STUDIES,
  COMMERCIAL_FORMATS,
  DESIGN_DECISIONS,
  INDUSTRIES,
  INSIGHTS,
  OFFERINGS,
  REFUSED_TEMPLATE_CLAIMS,
  TEMPLATE_INSPECTION,
  TIMELINE,
  assertOfferingScaffold,
  presentationRoute,
} from "../src/presentation/offering"
import { activateOffering, customerProjection, fileCollection, quoteFormat, requestOperation, reviewCatalog } from "../src/presentation/review"

test("the offering review runs and withholds every unpublished brief", () => {
  assertOfferingScaffold()
  assert.equal(TEMPLATE_INSPECTION.finding, "presentation-scaffold")
  assert.equal(OFFERINGS.length, 8)
  assert.equal(new Set(OFFERINGS.map((item) => item.family)).size, 3)
  assert.equal(DESIGN_DECISIONS.every((item) => item.implemented), true)
  assert.equal(INDUSTRIES.length, 0)
  assert.equal(CASE_STUDIES.length, 0)
  assert.equal(INSIGHTS.length, 0)
  assert.equal(TIMELINE.length, 0)
  assert.equal(REFUSED_TEMPLATE_CLAIMS.length, 7)
  assert.equal(presentationRoute("api").href, "/offering/contact")
  assert.equal(presentationRoute("login").href, "/offering/platform")
  assert.equal(requestOperation("track").allowed, false)
  assert.equal(requestOperation("payment").code, "acceptance-evidence-absent")
  assert.equal(quoteFormat("scoped-project", 12000).code, "price-refused")
  assert.equal(quoteFormat("licensed-product", null).paymentAuthorized, false)
  assert.equal(fileCollection({ collection: "case-studies", recordId: null, reviewed: false }).code, "no-customer-book")
  assert.equal(fileCollection({ collection: "insights", recordId: "a".repeat(64), reviewed: true }).stored, false)
  const catalog = reviewCatalog()
  assert.equal(catalog.length, 8)
  assert.equal(catalog.every((item) => item.activated === false && item.published === false && item.missingEvidence.length > 0), true)
  for (const offering of OFFERINGS) {
    const projection = customerProjection(offering)
    assert.equal(projection.published, false)
    assert.equal(projection.decisionSupported.length > 0, true)
    assert.equal(projection.technicalDetail.includes("Ledger") || projection.technicalDetail.includes("Intake") || projection.technicalDetail.includes("WLS") || projection.technicalDetail.includes("NCP"), true)
    assert.equal(projection.decisionSupported.includes("Ledger"), false)
  }
  const offering = OFFERINGS[0]
  const complete = {
    records: offering.evidence.map((requirement) => ({ requirement, bytes: Buffer.from(requirement) })),
    rights: { delivery: "allowed" as const, redistribution: "allowed" as const, commercialUse: "allowed" as const },
    quality: { kind: "measured" as const, scope: "one consignment", uncertainty: "stated", stamps: dataStamp({ receipt: { value: "2026-10-24T22:00:00.000Z", scale: "UTC" as const } }) },
    verifiedBadge: false,
    liveBadge: false,
    price: null,
    distributors: ["primary"],
    claimsIndependentConfirmation: true,
    reviewer: "person.reviewer",
    appointedBy: "authorized-reviewer" as const,
  }
  const forged = activateOffering(offering, { ...complete, verifiedBadge: true, distributors: ["primary", "mirror"] })
  assert.equal(forged.activated, false)
  assert.equal(forged.reasons.includes("blanket-badge"), true)
  assert.equal(forged.reasons.includes("mirror-not-corroboration"), true)
  const ready = activateOffering(offering, { ...complete, appointedBy: "worker" })
  assert.equal(ready.activated, false)
  assert.equal(ready.reasons.includes("reviewer-absent"), true)
  const passed = activateOffering(offering, complete)
  assert.equal(passed.activated, true)
  assert.equal(passed.published, true)
  assert.equal(passed.missingEvidence.length, 0)
  assert.equal(offering.available, false)
  const prose = JSON.stringify({ OFFERINGS, DESIGN_DECISIONS, COMMERCIAL_FORMATS })
  for (const banned of ["testimonial", "99.9", "iso 27001", "per kg", "insured up to"]) {
    assert.equal(prose.toLowerCase().includes(banned), false, banned)
  }
})
