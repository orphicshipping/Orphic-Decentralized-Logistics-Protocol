import assert from "node:assert/strict"
import test from "node:test"
import { isFoundationError } from "../src/foundation/canonical"
import { prepareSurfaceRead } from "../src/pilot/surface-read"

const denied = (code: string) => (error: unknown) => isFoundationError(error) && error.code === code

test("retained surface selectors choose fixed controllers and preserve exact source scope", () => {
  const input = { surface: "ui", source: { kind: "compute", jobId: "job-1", include: "status" } }
  const plan = prepareSurfaceRead(input)
  assert.equal(plan.path, "/api/pilot/compute?jobId=job-1&include=status")
  assert.equal(plan.purpose, "compute-status")
  assert.equal(plan.requiresRelease, false)
  input.source.jobId = "changed-after-admission"
  assert.equal(plan.source.jobId, "job-1")
  assert.equal(plan.path, "/api/pilot/compute?jobId=job-1&include=status")

  const cases = [
    [{ kind: "catalog" }, "/api/pilot/instruments", "instrumentation-catalog-inspection"],
    [{ kind: "compute", jobId: "job-1", include: "result" }, "/api/pilot/compute?jobId=job-1&include=result", "compute-result-inspection"],
    [{ kind: "twin", projectionId: "yard-1" }, "/api/pilot/twin?projectionId=yard-1", "twin-inspection"],
    [{ kind: "package", mode: "manifest", packageId: "dossier", version: "1" }, "/api/pilot/packages?mode=manifest&packageId=dossier&version=1", "package-management"],
    [{ kind: "package", mode: "correction", correctionId: "case-1" }, "/api/pilot/packages?mode=correction&correctionId=case-1", "package-correction-inspection"],
    [{ kind: "package", mode: "notice", correctionId: "case-1", deliveryId: "release-1" }, "/api/pilot/packages?mode=notice&correctionId=case-1&deliveryId=release-1", "package-correction-notice"],
  ] as const
  for (const [source, path, purpose] of cases) {
    const selected = prepareSurfaceRead({ surface: "ui", source })
    assert.equal(selected.path, path)
    assert.equal(selected.purpose, purpose)
  }
  const state = prepareSurfaceRead({ surface: "ui", source: { kind: "state", entityId: "shipment-1", validAt: "2026-10-27T12:00:00.000Z", knownAt: "2026-10-27T13:00:00.000Z" } })
  assert.equal(new URL(state.path, "https://local.test").searchParams.get("validAt"), "2026-10-27T12:00:00.000Z")
  assert.equal(state.purpose, "temporal-state-inspection")
  const released = prepareSurfaceRead({ surface: "dossier", source: { kind: "package", mode: "delivery", grantId: "grant-1", deliveryId: "release-1", purpose: "customer-inspection" } })
  assert.equal(released.requiresRelease, true)
  assert.equal(released.purpose, "customer-inspection")
  assert.deepEqual([...new URL(released.path, "https://local.test").searchParams.keys()], ["mode", "grantId", "deliveryId"], "Purpose belongs in the authenticated header, not the package controller's closed query.")
})

test("surface selectors reject ambiguity, raw object paths and programs before invoking a controller", () => {
  const source = { kind: "compute", jobId: "job-1", include: "result" }
  for (const value of [null, [], "compute", { surface: "api", source }, { surface: "UI", source }, { surface: "ui" },
    { surface: "ui", source, body: { cached: true } }, { surface: "ui", source: { ...source, objectKey: "tenants/tenant-b/secret" } },
    { surface: "ui", source: { ...source, jobId: "../other" } }, { surface: "ui", source: { ...source, jobId: "https://elsewhere.test" } },
    { surface: "ui", source: { kind: "compute", jobId: "job-1" } }, { surface: "ui", source: { ...source, include: "execute" } },
    { surface: "object", source: { kind: "object", path: "/etc/passwd" } }, { surface: "mcp", source: { kind: "execute", command: "sh" } },
    { surface: "ui", source: { kind: "twin", projectionId: "x".repeat(257) } },
    { surface: "ui", source: { kind: "state", entityId: "shipment", validAt: "date\nother", knownAt: "2026-10-27" } },
    { surface: "ui", source: { kind: "package", mode: "manifest", packageId: "dossier", version: "1", grantId: "grant-1" } },
  ]) assert.throws(() => prepareSurfaceRead(value), denied("read-surface-input"))
})

test("surface selectors reject getters, symbols, hidden fields and inherited identities without evaluating accessors", () => {
  let evaluations = 0
  const getterSource = Object.defineProperty({}, "kind", { enumerable: true, get() { evaluations++; return "catalog" } })
  const getterEnvelope = Object.defineProperty({ surface: "ui" }, "source", { enumerable: true, get() { evaluations++; return { kind: "catalog" } } })
  const hidden = Object.defineProperty({ kind: "catalog" }, "objectKey", { value: "secret", enumerable: false })
  const symbol = { kind: "catalog", [Symbol("path")]: "secret" }
  const inherited = Object.create({ kind: "catalog" })
  for (const value of [getterEnvelope, { surface: "ui", source: getterSource }, { surface: "ui", source: hidden },
    { surface: "ui", source: symbol }, { surface: "ui", source: inherited }, Object.assign(Object.create({}), { surface: "ui", source: { kind: "catalog" } })]) {
    assert.throws(() => prepareSurfaceRead(value), denied("read-surface-input"))
  }
  assert.equal(evaluations, 0)
  assert.equal(prepareSurfaceRead(Object.assign(Object.create(null), { surface: "ui", source: Object.assign(Object.create(null), { kind: "catalog" }) })).path, "/api/pilot/instruments")
})

test("object, graph, dossier and reviewer surfaces cannot widen their source authority or trigger agent releases", () => {
  for (const surface of ["object", "graph"]) {
    assert.equal(prepareSurfaceRead({ surface, source: { kind: "compute", jobId: "job", include: "result" } }).surface, surface)
    for (const source of [{ kind: "catalog" }, { kind: "compute", jobId: "job", include: "status" }, { kind: "twin", projectionId: "yard" }]) {
      assert.throws(() => prepareSurfaceRead({ surface, source }), denied("read-surface-scope"))
    }
  }
  assert.throws(() => prepareSurfaceRead({ surface: "dossier", source: { kind: "catalog" } }), denied("read-surface-scope"))
  assert.throws(() => prepareSurfaceRead({ surface: "mcp", source: { kind: "package", mode: "delivery", grantId: "grant", deliveryId: "release", purpose: "inspect" } }), denied("read-surface-scope"))
  const review = { surface: "ui", source: { kind: "review", actionDigest: "A".repeat(64) } }
  assert.throws(() => prepareSurfaceRead(review), denied("read-surface-service"))
  assert.equal(prepareSurfaceRead(review, true).reviewer, true)
  assert.throws(() => prepareSurfaceRead({ surface: "ui", source: { kind: "catalog" } }, true), denied("read-surface-service"))
  assert.throws(() => prepareSurfaceRead({ ...review, source: { ...review.source, actionDigest: "g".repeat(64) } }, true), denied("read-surface-input"))
})
