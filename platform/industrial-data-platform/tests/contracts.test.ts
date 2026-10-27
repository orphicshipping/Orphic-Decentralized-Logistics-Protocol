import assert from "node:assert/strict"
import test from "node:test"

import { FoundationError } from "../src/foundation/canonical"
import { assertIdentityResolution, assertSourceRegistration, SHARED_BOUNDARIES, type SourceRegistration } from "../src/platform/contracts"
import { catalogueCoverage } from "../src/platform/coverage"
import { decideIdentity } from "../src/platform/identity"
import { INVENTORY } from "../src/platform/inventory"

test("the coverage map keeps every tracked source and does not qualify any of them", () => {
  const rows = catalogueCoverage("ws-source-qualification")
  assert.equal(rows.length, INVENTORY.length)
  assert.equal(rows.length, 23)
  assert.equal(SHARED_BOUNDARIES.length, 8)
  assert.equal(rows.filter((row) => row.standing === "implemented").length, 4)
  assert.equal(rows.filter((row) => row.standing === "catalogued").length, 19)
  assert.equal(rows.some((row) => row.qualified !== false || row.production !== "NO-GO"), false)
  assert.equal(rows.every((row) => row.standing === "catalogued" || row.standing === "implemented"), true)
  const edgar = rows.find((row) => row.sourceId === "sec-edgar")
  assert.equal(edgar?.acquisitionMethod, "not-authorized")
  assert.match(edgar?.blocker ?? "", /contact/)
  assert.match(rows.find((row) => row.sourceId === "samsara-vehicle-gps")?.blocker ?? "", /token/)
  assert.equal(rows.find((row) => row.sourceId === "fmcsa-company-census")?.permissions.admission, false)
  assert.throws(
    () => assertSourceRegistration({ ...rows[0], qualified: true } as unknown as SourceRegistration),
    (error: unknown) => error instanceof FoundationError && error.code === "contract",
  )
})

test("a shared name is refused and does not issue a canonical id", () => {
  const decision = decideIdentity({
    basis: "name",
    workspaceId: "ws-source-qualification",
    sourceId: "fmcsa-company-census",
    left: {
      id: "ident-a",
      observationId: "obs-a",
      contentDigest: "sha256:" + "a".repeat(64),
      recordKey: "usdot:1",
      label: "ACME",
    },
    right: {
      id: "ident-b",
      observationId: "obs-b",
      contentDigest: "sha256:" + "b".repeat(64),
      recordKey: "usdot:2",
      label: "ACME TRANSPORT",
    },
  })
  assert.equal(decision.decision, "REFUSED")
  assert.equal(decision.canonicalId, null)
  assert.equal(decision.scientificAuthority, false)
  assert.match(decision.conditions, /name/i)
  assert.throws(
    () => assertIdentityResolution({ ...decision, decision: "MERGED" } as unknown as typeof decision),
    (error: unknown) => error instanceof FoundationError && error.code === "contract",
  )
})
