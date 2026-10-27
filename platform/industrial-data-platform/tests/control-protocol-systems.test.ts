import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { CONTROL_PROTOCOL_SOURCE, CONTROL_PROTOCOL_SYSTEMS, controlProtocolSystems } from "../src/platform/control-protocol-systems"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { repoRoot } from "./support"

const EXPECTED = ["CIW", "PPDA", "SCR", "ESM", "GSV", "RCI", "STFE", "GSIE", "SET", "CBSR", "FSRT", "TBRR", "OIT", "MCU", "SIDT", "FDIR", "EDSP", "GTE", "JSPT", "FTGR", "CSGSR", "CGGT", "ISGT", "TSDE", "PLSR", "CSE", "SRA", "YWIR", "ICRH"]

test("source inventory includes every diagram component plus the separately listed conformance harness", () => {
  assert.equal(CONTROL_PROTOCOL_SOURCE.diagramSystems, 28)
  assert.equal(CONTROL_PROTOCOL_SOURCE.stackSystems, 29)
  assert.deepEqual(CONTROL_PROTOCOL_SYSTEMS.map((system) => system.id).sort(), [...EXPECTED].sort())
  assert.equal(new Set(CONTROL_PROTOCOL_SYSTEMS.map((system) => system.sourceRevision)).size, 29)
  assert.equal(CONTROL_PROTOCOL_SYSTEMS.find((system) => system.id === "CIW")!.sourceRevision, CONTROL_PROTOCOL_SOURCE.sourceRevision)
  assert.equal(controlProtocolSystems, CONTROL_PROTOCOL_SYSTEMS)
})

test("every claimed local path exists and each method binding is registered to that actual entrypoint", () => {
  const catalog = scalingTransformationCatalog(repoRoot)
  for (const system of CONTROL_PROTOCOL_SYSTEMS) {
    assert.match(system.sourceRevision, /^[0-9a-f]{40}$/)
    assert.ok(system.sourceFileCount > 0)
    for (const local of system.localPaths) {
      assert.ok(!path.isAbsolute(local) && !local.split("/").includes(".."))
      assert.ok(fs.statSync(path.join(repoRoot, local)).isFile(), `${system.id}: ${local}`)
    }
    for (const id of system.transformationIds) {
      const spec = catalog.find((candidate) => candidate.id === id)
      assert.ok(spec, `${system.id}: ${id} must be registered`)
      assert.ok(system.localPaths.includes(spec.entrypoint.split("#")[0]!), `${system.id}: ${id} must bind its actual local source file`)
      assert.equal(spec.outputAdmission, "UNADMITTED")
    }
  }
})

test("registry retains licensing gaps and scientific scope without conferring external runtime authority", () => {
  for (const system of CONTROL_PROTOCOL_SYSTEMS) {
    assert.equal(system.sourceExecution, "NOT_EXECUTED")
    assert.equal(system.authority, "EXISTING_ORPHIC_BOUNDARIES")
    assert.ok(system.implementedScope.length > 20 && system.remainingGaps.length > 0)
    assert.ok(system.reviewedSourcePaths.length > 1)
    for (const evidence of system.licenseEvidence) assert.match(evidence.digest, /^sha256:[0-9a-f]{64}$/)
  }
  assert.deepEqual(CONTROL_PROTOCOL_SYSTEMS.find((system) => system.id === "ESM")!.licenseEvidence, [])
  assert.equal(CONTROL_PROTOCOL_SYSTEMS.find((system) => system.id === "SCR")!.status, "PARTIAL")
  assert.equal(CONTROL_PROTOCOL_SYSTEMS.find((system) => system.id === "ICRH")!.status, "PARTIAL")
  assert.deepEqual(CONTROL_PROTOCOL_SYSTEMS.find((system) => system.id === "CBSR")!.transformationIds, ["reconciliation.affine-exact", "reconciliation.rational-constraints"])
})

test("registry and every nested declaration are immutable at runtime", () => {
  const check = (value: unknown): void => {
    if (value !== null && typeof value === "object") { assert.equal(Object.isFrozen(value), true); Object.values(value).forEach(check) }
  }
  check(CONTROL_PROTOCOL_SYSTEMS); check(CONTROL_PROTOCOL_SOURCE)
  assert.throws(() => (CONTROL_PROTOCOL_SYSTEMS as unknown[]).push({}))
  assert.throws(() => { (CONTROL_PROTOCOL_SYSTEMS[0]!.localPaths as string[])[0] = "unregistered.ts" })
})
