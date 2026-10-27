import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { LOCAL } from "../src/foundation/qualification"
import { assertAuthorityDesign } from "../src/industrial/authority-design"
import { engineeringBaseline, REPORTED_REVISION } from "../src/industrial/baseline"
import {
  assertCurrentPolicy,
  assertLotLineage,
  assertNoRightsExpansion,
  assertNoSelfAdmission,
  assertNoSilentUnitChange,
  assertProvenance,
  reconcileQuantities,
  type DomainRecord,
} from "../src/industrial/domain"
import { readMaterialLot } from "../src/industrial/materials-adapter"
import { assertOperatingContract, blockedSourceOwners, operatingContract } from "../src/industrial/operating-contract"
import { assertStorageDesign, STORAGE_DESIGN } from "../src/industrial/storage-design"
import { readConsignment } from "../src/industrial/transport-adapter"
import { repoRoot } from "./support"

test("the engineering baseline matches files and keeps the cited revision distinct", () => {
  const baseline = engineeringBaseline(repoRoot)
  assert.equal(baseline.reportedRevision, REPORTED_REVISION)
  if (baseline.treeRevision) {
    assert.equal(baseline.reportedRevisionIsAncestor, false)
    assert.match(baseline.treeRevision, /^[0-9a-f]{40}$/)
    assert.notEqual(baseline.treeRevision, REPORTED_REVISION)
  } else {
    assert.equal(baseline.reportedRevisionIsAncestor, null)
    assert.equal(baseline.workingTreeDirty, null)
  }
  assert.equal(baseline.huronSouth.platformAcceptance, false)
  assert.equal(baseline.huronSouth.role, "synthetic-regression-fixture")
  assert.equal(baseline.hostedDeployment, null)
  assert.equal(baseline.production, "NO-GO")
  assert.equal(baseline.capabilities.every((item) => item.missingFiles.length === 0), true)
  assert.equal(baseline.capabilities.filter((item) => item.standing === "blocked").length > 0, true)
  assert.equal(baseline.artifacts.pinsInTree, 15)
  assert.equal(baseline.artifacts.citedPackSize, 15)
  assert.equal(baseline.artifacts.unsuppliedPins, 0)
  assert.equal(baseline.artifacts.installed, false)
  assert.equal(baseline.artifacts.transformationsImplemented, false)
  assert.equal(baseline.artifacts.presentMismatch.length, 0)
  assert.equal(baseline.artifacts.committed.every((item) => item.matches), true)
  if (baseline.artifacts.cache.length > 0) assert.equal(baseline.artifacts.cacheVerified, true)
  assert.equal(baseline.crosswalk.integrated, false)
  assert.equal(baseline.crosswalk.reuseCandidatesPresent.length, 0)
  for (const item of [...baseline.artifacts.committed, ...baseline.artifacts.cache]) {
    if (item.present) assert.equal(item.matches, true)
  }
})

test("the operating contract refuses industrial grade while criteria are blank", () => {
  const contract = operatingContract()
  assertOperatingContract(contract)
  assert.equal(contract.industrialGrade, false)
  assert.equal(contract.criteria.length, 15)
  assert.equal(contract.criteria.every((item) => item.value === null), true)
  assert.equal(contract.blockedSources.length, 19)
  assert.equal(blockedSourceOwners().some((item) => item.sourceId === "fmcsa-company-census"), false)
  assert.equal(contract.failures.length, 8 * 6)
  assert.equal(contract.scope.modes.join(","), "land,air,sea")
  assert.equal(contract.engineeringCaps.exactScanMaxBytes, 1_048_576)
  assert.equal(contract.releaseProfile.replacesFullProgram, false)
  assert.equal(LOCAL.tokens.ada.includes("local."), true)
})

test("domain adapters agree and the invariants reject silent repair", () => {
  const bytes = Buffer.from(JSON.stringify({
    lotId: "lot-1",
    consignmentId: "c-1",
    unit: "kg",
    quantity: null,
    presence: "unknown",
    mode: "sea",
  }))
  const lot = readMaterialLot(bytes, "ws-source-qualification", "2026-10-25T20:00:00Z")
  const consignment = readConsignment(bytes, "ws-source-qualification", "2026-10-25T20:00:00Z")
  assert.equal(lot.id, consignment.body.lotId)
  assert.equal(lot.unit, consignment.unit)
  assert.equal(lot.quantity, null)
  assert.equal(consignment.quantity, null)
  assert.equal(lot.presence, "unknown")
  const derived: DomainRecord = {
    ...lot,
    kind: "transformation",
    provenance: { inputDigests: [], parentIds: [] },
  }
  assert.throws(() => assertProvenance(derived), (error: unknown) => isFoundationError(error) && error.code === "provenance")
  assert.throws(() => assertNoSilentUnitChange("kg", "lb", null), (error: unknown) => isFoundationError(error) && error.code === "unit")
  assertNoSilentUnitChange("kg", "lb", "declared-mass-conversion")
  const child: DomainRecord = { ...lot, id: "lot-1a", provenance: { inputDigests: [], parentIds: ["lot-1"] } }
  assertLotLineage("lot-1", child)
  const open = reconcileQuantities({
    parent: 10,
    parentPresence: "observed",
    children: [{ quantity: null, presence: "unknown" }],
    boundary: "plant-day",
    basis: "dry",
    tolerance: 0,
  })
  assert.equal(open.status, "unresolved")
  assert.equal(open.difference, null)
  const imbalance = reconcileQuantities({
    parent: 10,
    parentPresence: "observed",
    children: [
      { quantity: 4, presence: "observed" },
      { quantity: 5, presence: "observed" },
    ],
    boundary: "plant-day",
    basis: "dry",
    tolerance: 0,
  })
  assert.equal(imbalance.status, "imbalance-recorded")
  assert.equal(imbalance.repaired, false)
  assert.equal(imbalance.difference, -1)
  assert.throws(() => assertNoSelfAdmission("worker", "ADMITTED"), (error: unknown) => isFoundationError(error) && error.code === "ncp-cannot-admit")
  assert.throws(
    () => assertNoRightsExpansion(
      { ingest: true, derive: false, retrieve: true, redistribute: false, admission: false },
      { ingest: true, derive: true, retrieve: true, redistribute: false, admission: false },
    ),
    (error: unknown) => isFoundationError(error) && error.code === "rights",
  )
  assert.throws(() => assertCurrentPolicy(2, 3), (error: unknown) => isFoundationError(error) && error.code === "stale-policy")
})

test("storage and authority boundaries preserve the journal's authority", () => {
  assertStorageDesign()
  assertAuthorityDesign()
  assert.equal(STORAGE_DESIGN.computePlane.status, "implemented-rehearsal")
  assert.equal(STORAGE_DESIGN.computePlane.authoritative, false)
  assert.equal(STORAGE_DESIGN.computePlane.outputAdmission, "UNADMITTED")
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")) as {
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
    scripts: { ci: string }
  }
  for (const version of [...Object.values(pkg.dependencies), ...Object.values(pkg.devDependencies)]) {
    assert.equal(/^[~^]/.test(version), false, version)
  }
  assert.match(pkg.scripts.ci, /tsc/)
  assert.equal(fs.existsSync(path.join(repoRoot, ".github/workflows/ci.yml")), true)
  assert.equal(pkg.dependencies.pg, "8.23.1")
  assert.equal(pkg.devDependencies["@types/pg"], "8.23.1")
})
