import assert from "node:assert/strict"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { compileDossier, exportLineage } from "../src/products/dossier"
import { exposureReport } from "../src/products/exposure"
import { evidenceFindings, evidenceTimeline } from "../src/products/findings"
import { draftMovement, recordMovementStatus, WORKED_LAND_MOVEMENT, WORKED_MULTIMODAL } from "../src/products/movement"
import { repoRoot } from "./support"

test("retained sources become an exposure report, a dossier, and a lineage export", () => {
  const exposure = exposureReport(repoRoot)
  assert.equal(exposure.length, 4)
  assert.equal(exposure.every((theme) => theme.concentration === "single-source"), true)
  assert.equal(exposure.find((theme) => theme.id === "motor-carrier")?.observations, 1)
  assert.equal(exposure.find((theme) => theme.id === "diesel")?.observations, 3)
  assert.equal(exposure.find((theme) => theme.id === "crude-copper-price")?.observations, 64)
  assert.equal(exposure.find((theme) => theme.id === "copper-positioning")?.observations, 4)
  assert.equal(exposure.find((theme) => theme.id === "motor-carrier")?.redistribution.includes("NOT_GRANTED"), true)
  const lineage = exportLineage(repoRoot)
  assert.equal(lineage.length, 4)
  assert.equal(lineage.every((row) => row.digest?.startsWith("sha256:") && row.admission === "UNADMITTED"), true)
  const dossier = compileDossier(repoRoot, "diesel and copper", ["eia-weekly-diesel", "missing-source"])
  assert.equal(dossier.cutoff, "2026-10-24T22:00:00.000Z")
  assert.equal(dossier.missingSources.includes("missing-source"), true)
  assert.equal(dossier.admission, "UNADMITTED")
  const findings = evidenceFindings(repoRoot)
  assert.equal(findings.sources, 23)
  assert.equal(findings.retained, 4)
  assert.equal(findings.observations, 1 + 3 + 64 + 4)
  assert.equal(evidenceTimeline(repoRoot).some((event) => event.scale === "GPS" && event.sourceId === "acht"), true)
})

test("a movement scope drafts legs and refuses a status without its own stamp", () => {
  const refused = draftMovement({ commodity: "", stops: ["A"], modes: [], constraints: [], massKg: null })
  assert.equal(refused.status, "refused")
  assert.equal(refused.price, null)
  const land = draftMovement(WORKED_LAND_MOVEMENT)
  assert.equal(land.status, "scope-drafted")
  assert.equal(land.legs.length, 1)
  assert.equal(land.legs[0]?.booked, false)
  assert.equal(land.insuranceOffered, false)
  assert.throws(
    () => recordMovementStatus(land, { status: "delivered", role: "receipt", value: null, scale: null }),
    (error: unknown) => isFoundationError(error) && error.code === "movement",
  )
  const observed = recordMovementStatus(land, { status: "arrived", role: "receipt", value: "2026-10-24T22:00:00.000Z", scale: "UTC" })
  assert.equal(observed.events.length, 1)
  assert.equal(observed.events[0]?.stamp.scale, "UTC")
  const multi = draftMovement(WORKED_MULTIMODAL)
  assert.equal(multi.legs.map((leg) => leg.mode).join(","), "land,sea,land")
  assert.equal(multi.handoffs.length, 2)
  assert.equal(multi.handoffs.every((handoff) => handoff.operator === null), true)
})
